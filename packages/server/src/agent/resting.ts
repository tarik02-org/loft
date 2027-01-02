import { priceAt, speedFor } from "@loft/domain/Model";
import { millisOf, rows, uuid } from "@loft/database/Store";
import { query } from "@loft/database/statements";
import { EngineId } from "@loft/domain/Engine";
import { usesPlugin } from "@loft/domain/Settings";
import * as Thread from "@loft/domain/Thread";
import { tokensOf } from "@loft/domain/Usage";
import type { Rest } from "@loft/plugin/server/Rests";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import { Engines } from "../engines/Engines.ts";
import { makeContextSize } from "../history/contextSize.ts";
import { History } from "../history/History.ts";
import { PluginRegistry } from "../registry/PluginRegistry.ts";
import { Projects } from "../projects/Projects.ts";
import { Stopping } from "../site/Stopping.ts";
import { ThreadEvents } from "../threads/ThreadEvents.ts";
import { Threads } from "../threads/Threads.ts";
import { AgentSessions } from "./AgentSessions.ts";
import type { makeCompaction } from "./compaction.ts";
import { makeLeftAlone } from "./leftAlone.ts";

const asFound = rows(Schema.Struct({ found: Schema.Boolean }));
const Left = Schema.Struct({ id: Thread.ThreadId, engine: EngineId, until: Schema.Finite });
/** A rest that this server knows from the database alone, with the engine that has the conversation. */
type Left = typeof Left.Type;
const asLeft = rows(Left);

/** So often it looks for threads whose agents came to their end elsewhere: at a server before this one, or beside it. */
const LOOK = Duration.minutes(1);
/** Of threads that are due in the same moment, as after a start. */
const SUMMED_UP_AT_ONCE = 4;
/** In milliseconds. A request that is sent later may find that the provider has forgotten the conversation. */
const TIME_TO_ASK = 15_000;
/** In milliseconds: what the database has of a time is a little off. */
const SAME = 1000;

/** Has plugins do what they do while a thread rests, until its agent goes on. */
export const makeResting = Effect.fn("makeResting")(function* (options: {
  /** Has a conversation summed up. */
  readonly compact: Effect.Success<ReturnType<typeof makeCompaction>>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const engines = yield* Engines;
  const events = yield* ThreadEvents;
  const hooks = (yield* PluginRegistry).restHooks;
  const projects = yield* Projects;
  const sessions = yield* AgentSessions;
  const threads = yield* Threads;
  const history = yield* History;
  const { isStopping } = yield* Stopping;
  const { isLeftAlone } = yield* makeLeftAlone();
  const sizeOf = makeContextSize(sql);
  const resting = yield* FiberMap.make<Thread.ThreadId>();
  const summing = yield* Semaphore.make(SUMMED_UP_AT_ONCE);
  /** Of which rests plugins were told: until when each is kept, and whether the price of its model was known. */
  const told = new Map<Thread.ThreadId, { readonly until: number; readonly hasPrice: boolean }>();

  /** Whether a person has written in it, and not only agents and automations. */
  const isOfPerson = (id: Thread.ThreadId) =>
    Effect.map(
      sql`
        SELECT EXISTS (
          SELECT 1 FROM items i JOIN branches b ON b.id = i.branch_id
          WHERE b.thread_id = ${uuid(id)} AND i.kind = 'User' AND NOT i.head ? 'from'
        ) AS found
      `.pipe(asFound, query),
      ([row]) => row?.found === true,
    );
  const lastItem = (id: Thread.ThreadId) =>
    Effect.map(history.itemsAround(id, Number.MAX_SAFE_INTEGER, 1), (items) => items.at(-1));
  /** What it shows last: another place once somebody had it summed up, or chose another version. */
  const endOf = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    return `${yield* history.branch(id)} ${(yield* lastItem(id))?.position}`;
  });

  /** What the provider was asked last, and until when it keeps that; nothing if that is not known, or no use. */
  const lastOf = Effect.fnUntraced(function* (id: Thread.ThreadId, left: Left | undefined) {
    if (left !== undefined) {
      const running = yield* engines.find(left.engine);
      if (running === undefined) {
        // It may come yet.
        return undefined;
      }
      told.set(id, { until: left.until, hasPrice: true });
      const size = running.engine.can.compact === true ? yield* sizeOf(id) : null;
      return size === null ? undefined : { keptUntil: left.until, size };
    }
    // A hook may sleep until the cache expires. It needs the figures, not a hold on the session.
    const session = yield* sessions.held(id);
    const call = session?.lastCall();
    if (session?.compact === undefined || call?.keptUntil === undefined || call.used === undefined) {
      return undefined;
    }
    told.set(id, { until: call.keptUntil, hasPrice: true });
    return { keptUntil: call.keptUntil, size: tokensOf(call.used) };
  }, Effect.scoped);

  /** Sums a thread up that has rested since it was as given, in time for its provider to read it for less. */
  const sumUp = Effect.fnUntraced(function* (
    { id, model, engine, effort, speed }: Thread.Thread,
    { end, keptUntil, size }: { readonly end: string; readonly keptUntil: number; readonly size: number },
  ) {
    const timeLeft = Effect.map(Clock.currentTimeMillis, (now) => keptUntil - now);
    const isAsItWas = Effect.map(endOf(id), (now) => now === end);
    const doing = Effect.gen(function* () {
      const now = yield* threads.meta(id);
      if (isStopping()) {
        return "this server stops";
      }
      if ((yield* timeLeft) < TIME_TO_ASK) {
        return "its provider may have forgotten it by now";
      }
      if (now.model !== model || now.engine !== engine || now.effort !== effort || now.speed !== speed) {
        return "it works with something else now, whose provider does not have it";
      }
      if (!(yield* isLeftAlone(id))) {
        return "somebody writes in it, or something there waits or goes on";
      }
      if (!(yield* isAsItWas)) {
        return "it went on or was compacted meanwhile";
      }
      // One that stops gives it away in a moment, and does nothing more itself.
      yield* sessions.free(id);
      // From here on no other server does anything there: one that did it a moment ago is seen now.
      const session = yield* sessions.get(id);
      if (!(yield* isAsItWas)) {
        return "it went on or was compacted meanwhile";
      }
      // Compaction borrows the session again. Give ours back if a change is waiting for it.
      const isDone = yield* options.compact(id).pipe(
        Effect.raceFirst(session.over),
        // Its agent does not stop for that.
        Effect.onInterrupt(() =>
          Effect.logInfo("A thread went on while it was being compacted", { threadId: id, tokens: size }),
        ),
      );
      return isDone ? undefined : "its agent did not do it";
    }).pipe(
      Effect.scoped,
      Effect.catchTag("LeaseLost", () => Effect.succeed("another server has it")),
      Semaphore.withPermits(summing, 1),
    );
    const about = { threadId: id, tokens: size };
    const secondsLeft = Math.round((yield* timeLeft) / 1000);
    const why = yield* doing;
    yield* why === undefined
      ? Effect.logInfo("A thread was compacted while it rested, before its provider forgot it", {
          ...about,
          secondsLeft,
        })
      : Effect.logInfo("A thread was due to be compacted while it rested, and was not", { ...about, why });
    return why === undefined;
  });

  const rest = Effect.fn("AgentRunner.rest")(
    function* (id: Thread.ThreadId, left?: Left) {
      if (hooks.resting.all().length === 0) {
        return;
      }
      // What its model said last is kept from then on, and the agent comes to its end a moment later. The next look has it.
      if (left !== undefined && (yield* threads.meta(id)).state !== "idle") {
        return;
      }
      const last = yield* lastOf(id, left);
      // What its model was asked last is of no use once it was summed up since: it is not as long any more.
      if (last === undefined || (yield* lastItem(id))?.content._tag === "Compaction") {
        return;
      }
      const end = yield* endOf(id);
      const thread = yield* threads.get(id);
      if (thread.state !== "idle" || thread.parent !== null || !(yield* isOfPerson(id))) {
        return;
      }
      const settings = yield* projects.settingsOf(thread);
      const engine = left?.engine ?? thread.engine;
      const offered = (yield* engines.models).find((one) => one.id === thread.model && one.engine === engine);
      const price = offered === undefined ? null : priceAt(offered.facts, speedFor(offered, thread.speed));
      if (left !== undefined && price === null) {
        // As a server starts, prices may still be on their way: it is told again then.
        told.set(id, { until: left.until, hasPrice: false });
      }
      const rested: Rest = {
        thread,
        size: last.size,
        price,
        keptUntil: last.keptUntil,
        // As it is by then: a person may have changed it since.
        option: (name) =>
          Effect.map(Effect.orDie(projects.settingsOf(thread)), ({ pluginOptions }) => pluginOptions.get(name)?.value),
        sumUp: sumUp(thread, { end, ...last }).pipe(
          Effect.tapError((error) =>
            Effect.logWarning("A conversation was not summed up while it rested", { threadId: id, error }),
          ),
          Effect.orElseSucceed(() => false),
        ),
      };
      yield* Effect.forEach(
        hooks.resting.all().filter(({ plugin }) => usesPlugin(settings, plugin)),
        ({ plugin, run }) =>
          Effect.suspend(() => run(rested)).pipe(
            Effect.catchDefect((defect) =>
              Effect.logError("What a plugin does while a thread rests broke", { plugin, defect }),
            ),
          ),
        { concurrency: "unbounded", discard: true },
      );
    },
    Effect.scoped,
    Effect.ignore({ log: "Warn", message: "Nothing was done while a thread rested" }),
  );

  yield* events.settled.pipe(
    Stream.runForEach((id) => FiberMap.run(resting, id, rest(id))),
    Effect.forkScoped({ startImmediately: true }),
  );
  yield* events.begins.pipe(
    Stream.runForEach((id) => FiberMap.remove(resting, id)),
    Effect.forkScoped({ startImmediately: true }),
  );

  /** Goes on with rests that began elsewhere. No session is opened for that. */
  const look = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    for (const [id, { until }] of told) {
      if (until < now) {
        told.delete(id);
      }
    }
    // What a session was set to is what its provider has: whoever set the thread to something else goes on with that.
    const all = yield* sql`
      SELECT t.id::text AS id, s.engine, ${millisOf(sql, "s.cached_until")} AS until
      FROM engine_sessions s JOIN branches b ON b.id = s.branch_id AND b.is_current JOIN threads t ON t.id = b.thread_id
      WHERE s.cached_until > to_timestamp(${now}::float8 / 1000) AND s.model = t.model
        AND s.speed=t.speed AND s.effort IS NOT DISTINCT FROM t.effort AND (t.engine IS NULL OR t.engine = s.engine)
        AND NOT EXISTS (SELECT 1 FROM engine_sessions o WHERE o.branch_id = s.branch_id AND o.seq > s.seq)
    `.pipe(asLeft, query);
    for (const left of all) {
      const before = told.get(left.id);
      const isRunning = FiberMap.hasUnsafe(resting, left.id);
      // Nobody says here that a thread goes on elsewhere: with a new rest, the one that plugins still have is over.
      const isKnown =
        before === undefined ? isRunning : Math.abs(before.until - left.until) < SAME && (before.hasPrice || isRunning);
      if (!isKnown) {
        yield* FiberMap.run(resting, left.id, rest(left.id, left));
      }
    }
  });
  yield* look.pipe(
    // BOUNDARY: Keep polling for resting threads even if an entire scan crashes.
    Effect.ignoreCause({ log: "Warn", message: "Threads that rest were not looked for" }),
    Effect.repeat(Schedule.spaced(LOOK)),
    Effect.forkScoped,
  );
});

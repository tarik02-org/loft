import { ask, asked, makeAtomically, orDieAway } from "@loft/database/Store";
import { throughOutages } from "@loft/database/statements";
import type { Change } from "@loft/domain/Change";
import type { ThreadId } from "@loft/domain/Thread";
import { keepLooking } from "@loft/utils/keepLooking";
import * as Iso from "@loft/utils/Iso";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { Changes } from "../changes/Changes.ts";
import { EnvironmentProviders } from "../environments/EnvironmentProviders.ts";
import { MachineRecords } from "../environments/MachineRecords.ts";
import { MachineStore } from "../environments/MachineStore.ts";
import type { MachineWait } from "../environments/MachineStore.ts";
import { MachineStoreLive } from "../environments/MachineStoreLive.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { ThreadStoreLive } from "../history/ThreadStoreLive.ts";
import { Projects } from "../projects/Projects.ts";
import { HappeningStore } from "../threads/HappeningStore.ts";
import { HappeningStoreLive } from "../threads/HappeningStoreLive.ts";
import { ThreadEvents } from "../threads/ThreadEvents.ts";
import { Threads } from "../threads/Threads.ts";
import { Machines } from "../machines/Machines.ts";
import { makeMachineLimits } from "../machines/machineLimits.ts";

/** Each that is told wakes a machine, and all of them at once would bring their server down again. */
const PACE = Duration.seconds(15);
/** So long nobody else gets the place of one that was told. It may be in the middle of something. */
const KEPT = Duration.minutes(5);
/** Another server may have had the news that let one have its turn, and be gone. */
const LOOK_AGAIN = Duration.toMillis("1 minute");

/** What may let one have its turn: a machine that sleeps, a server that is back, or another limit. */
const DECIDES: ReadonlySet<Change> = new Set([
  "machines",
  "environmentProviders",
  "settings",
  "presets",
  "zones",
  "projects",
]);

/** Tells agents that were refused a machine once they can have it: each once, one after another, the first one first. */
export const makeMachineTurns = Effect.fn("makeMachineTurns")(function* (
  pace: Duration.Input = PACE,
  giveTurn?: Machines["Service"]["giveTurn"],
) {
  const paceMs = Duration.toMillis(pace);
  const store = yield* MachineStore;
  const records = yield* MachineRecords;
  const providers = yield* EnvironmentProviders;
  const projects = yield* Projects;
  const threads = yield* Threads;
  const threadStore = yield* ThreadStore;
  const happenings = yield* HappeningStore;
  const events = yield* ThreadEvents;
  const { topics } = yield* Changes;
  const atomically = yield* makeAtomically();
  const { turns } = yield* makeMachineLimits();

  /** The name of what it waits for, `null` for a new one; nothing if that does not matter any more. */
  const wanted = Effect.fnUntraced(function* ({ threadId, environmentId }: MachineWait) {
    const thread = Option.getOrUndefined(yield* Effect.option(threads.meta(threadId)));
    if (thread === undefined) {
      return undefined;
    }
    if (environmentId === null) {
      return null;
    }
    const record = yield* records.get(environmentId);
    const isThere = record !== undefined && record.state !== "lost" && record.wanted !== "deleted";
    const equipped = Option.getOrUndefined(yield* Effect.option(projects.equipped(thread.projectId, threadId)));
    return isThere ? equipped?.environments.find(({ id }) => id === environmentId)?.name : undefined;
  });

  const tell = Effect.fnUntraced(function* ({ threadId, ceiling, since }: MachineWait, environment: string | null) {
    yield* ask(threadStore.takePositions(threadId, 0));
    const now = yield* Clock.currentTimeMillis;
    const key = `machine:${now}`;
    const kept = `You were refused it at ${Iso.minute(since)} UTC. A place among those that are awake is kept for you for ${Duration.format(KEPT)}`;
    const text =
      environment === null
        ? `You can create an environment now, with \`create_environment\`. ${kept}.`
        : `${environment} can be used again. ${kept}.`;
    const happening = { _tag: "Sandbox" as const, environment, at: Iso.of(now), text };
    yield* ask(happenings.add({ threadId, key, same: key, happening, subscriptionId: null, isTold: false, ceiling }));
    yield* store.noteTold(threadId);
  });

  /** Tells the next one, and forgets those that need it no more. Answers whether there was one. */
  const advance = Effect.gen(function* () {
    // Who counts those that are awake, or begins to wait, does so before or after this.
    yield* store.lockCount;
    const now = yield* Clock.currentTimeMillis;
    const names = new Map<ThreadId, string | null>();
    for (const wait of yield* store.waits) {
      if (wait.callId !== undefined) {
        continue;
      }
      const isOver = wait.toldAt !== null && now - wait.toldAt >= Duration.toMillis(KEPT);
      const environment = isOver ? undefined : yield* wanted(wait);
      if (environment === undefined) {
        yield* store.endWait(wait.threadId);
      } else {
        names.set(wait.threadId, environment);
      }
    }
    for (const next of yield* turns) {
      if (next.callId !== undefined) {
        if (giveTurn !== undefined && (yield* giveTurn({ threadId: next.threadId, callId: next.callId }))) {
          return "call";
        }
      } else if (next.toldAt === null) {
        yield* tell(next, names.get(next.threadId) ?? null);
        return "message";
      }
    }
    return undefined;
  }).pipe(atomically, orDieAway);

  const awayNow = Effect.map(providers.all, (all) => all.flatMap(({ id, away }) => (away === undefined ? [] : [id])));
  let away = yield* awayNow;
  /** When one was told last, or a server came back, of whose machines nothing is known for a moment. */
  let last = -Infinity;
  const round = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const before = away;
    away = yield* awayNow;
    last = before.some((id) => !away.includes(id)) ? now : last;
    if (now - last < paceMs) {
      return last + paceMs - now;
    }
    const sent = (yield* orDieAway(asked(store.waits))).length === 0 ? undefined : yield* advance;
    if (sent === undefined) {
      return LOOK_AGAIN;
    }
    last = now;
    if (sent === "message") {
      yield* events.publish({ _tag: "Wakes" });
    }
    return paceMs;
  }).pipe(throughOutages);

  const news = yield* Queue.sliding<void>(1);
  yield* Stream.merge(
    providers.changes,
    topics.pipe(
      Stream.filter((all) => all.some((one) => DECIDES.has(typeof one === "string" ? one : one.topic))),
      Stream.map(() => undefined),
    ),
  ).pipe(
    Stream.runForEach(() => Queue.offer(news, undefined)),
    Effect.forkScoped({ startImmediately: true }),
  );
  yield* keepLooking({
    round,
    news: Queue.take(news),
    broken: "It was not looked for agents that wait for a sandbox",
    afterBroken: LOOK_AGAIN,
  }).pipe(Effect.forkScoped);
});

export const MachineTurnsLive = (pace?: Duration.Input) =>
  Layer.effectDiscard(Effect.flatMap(Machines, ({ giveTurn }) => makeMachineTurns(pace, giveTurn))).pipe(
    Layer.provide(Layer.mergeAll(MachineStoreLive, ThreadStoreLive, HappeningStoreLive)),
  );

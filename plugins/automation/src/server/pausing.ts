import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import type { RowBroken } from "@loft/database/Store";
import { NOTHING } from "@loft/domain/quietEnd";
import type { PutAwayBy, ThreadId } from "@loft/domain/Thread";
import { Self } from "@loft/plugin/Self";
import { Projects } from "@loft/plugin/server/Projects";
import type { Standing } from "@loft/plugin/server/Standing";
import { Threads } from "@loft/plugin/server/Threads";
import { Work } from "@loft/plugin/server/Work";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Iso from "@loft/utils/Iso";
import * as JsonText from "@loft/utils/JsonText";
import { keepLooking } from "@loft/utils/keepLooking";
import * as Plural from "@loft/utils/Plural";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import type * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";

import type { AutomationId } from "../Automation.ts";
import type { Thing } from "../contract/Sources.ts";
import { TOPICS } from "../topics.ts";
import { AutomationStore } from "./AutomationStore.ts";
import type { StoredAutomation } from "./AutomationStore.ts";
import { describeTrigger } from "./describing.ts";
import type { Performing } from "./performing.ts";
import { WHOLE_BODY } from "./receiving.ts";

/** Another server may have been told that a thread is back. */
const LOOK_AGAIN = Duration.minutes(1);
/** The most characters of what each was to say. */
const LONGEST_PROMPT = 600;

const WHY = "this thread or its project was settled";
const DECIDE = `None of it is made up for by itself. Do what is still worth doing now. If nothing is, answer only \`${NOTHING}\` and not a word more: then the person is not told.`;

type Missing = StoredAutomation & { readonly missed: NonNullable<StoredAutomation["missed"]> };
const isMissing = (one: StoredAutomation): one is Missing => one.missed !== null;

/** What one of them did not do, for an agent. */
function lineOf({ title, trigger, destination, prompt, missed: { count, since } }: Missing): string {
  const from = `${Iso.minute(since)} UTC`;
  const place = destination._tag === "Thread" ? "" : ", in a new thread each time";
  const what =
    trigger._tag === "Once"
      ? `was due at ${from}${place}`
      : trigger._tag === "Request"
        ? `${Plural.count(count, "request")} came since ${from}${place}`
        : `${describeTrigger(trigger)}${place}, would have run ${Plural.count(count, "time")} since ${from}`;
  return `- “${title}”: ${what}. Its message: ${Excerpt.start(prompt, LONGEST_PROMPT)}`;
}

/** What the list of its runs says of all that. */
const runOf = ({ trigger, missed: { count } }: Missing) => ({
  state: "Skipped" as const,
  detail: trigger._tag === "Once" ? "Was due while paused" : `Missed ${Plural.count(count, "run")} while paused`,
});

/**
 * Has automations rest while the thread they write to is settled, or the project that they begin threads in, and
 * tells an agent what they missed once that is over.
 */
export const makePausing = Effect.fn("makePausing")(function* ({
  note,
  isPlaced,
}: Pick<Performing, "note" | "isPlaced">) {
  const store = yield* AutomationStore;
  const threads = yield* Threads;
  const projects = yield* Projects;
  const work = yield* Work;
  const { tell } = yield* Self;
  const atomically = yield* makeAtomically();

  const pausedAmong = Effect.fnUntraced(function* (all: ReadonlyArray<StoredAutomation>) {
    const away = yield* threads.putAway(
      all.flatMap(({ destination }) => (destination._tag === "Thread" ? [destination.threadId] : [])),
    );
    const settled = yield* projects.settled([
      ...new Set(all.flatMap(({ destination, projectId }) => (destination._tag === "Thread" ? [] : [projectId]))),
    ]);
    return new Map(
      all.flatMap(({ id, destination, projectId }): ReadonlyArray<readonly [AutomationId, PutAwayBy]> => {
        const by =
          destination._tag === "Thread"
            ? away.get(destination.threadId)
            : settled.has(projectId)
              ? ("project" as const)
              : undefined;
        return by === undefined ? [] : [[id, by]];
      }),
    );
  });

  /** The thread whose agent hears what one missed: its own, the one that had it made, or the first of its project. */
  const hearerOf = Effect.fnUntraced(function* ({ destination, madeBy, projectId }: StoredAutomation) {
    if (destination._tag === "Thread") {
      return destination.threadId;
    }
    const maker =
      madeBy === null ? undefined : yield* Effect.catchTag(threads.get(madeBy), "NotFound", () => Effect.undefined);
    return maker?.projectId === projectId && maker.closedAt === null && maker.parent === null
      ? maker.id
      : yield* threads.leadOf(projectId);
  });

  const noteMissed = Effect.fnUntraced(function* (one: Missing) {
    yield* note(one.id, `missed:${one.missed.since}`, runOf(one));
    yield* store.forgetMissed(one.id);
  });

  /** One message for all that one agent hears of, with the word of the same people behind it. */
  const tellTogether = Effect.fnUntraced(function* (
    hearer: ThreadId | undefined,
    standing: Standing,
    ids: ReadonlyArray<AutomationId>,
  ) {
    const missing: Array<Missing> = [];
    for (const id of ids) {
      // Another server may have told it just now.
      yield* store.lock(id);
      const one = yield* store.get(id);
      if (one !== undefined && isMissing(one)) {
        missing.push(one);
      }
    }
    const [first] = missing;
    if (first === undefined) {
      return;
    }
    if (hearer !== undefined) {
      yield* work.send(hearer, `${first.id}:missed:${first.missed.since}`, {
        text: [
          `This was planned and did not run while ${WHY}. From now on it goes on by itself, at its next times.`,
          missing.map(lineOf).join("\n"),
          DECIDE,
        ].join("\n\n"),
        note: `Missed while paused: ${missing.map(({ title }) => title).join(", ")}`,
        isQuiet: true,
        standing,
      });
    }
    yield* Effect.forEach(missing, noteMissed, { discard: true });
  });

  /** Those that look at something, and have been told to look at once. They tell themselves what came in. */
  const hurried = new Set<AutomationId>();
  const tellMissed = Effect.fnUntraced(function* (stir: Effect.Effect<void>) {
    const ids = new Set(yield* ask(store.missed));
    if (ids.size === 0) {
      return;
    }
    const all = yield* Effect.filter(
      (yield* ask(store.list)).filter(({ id }) => ids.has(id)),
      isPlaced,
    );
    const paused = yield* pausedAmong(all);
    const back = all.filter(({ id }) => !paused.has(id));
    const looking = back.filter(({ id, isOn, trigger }) => trigger._tag === "Comes" && isOn && !hurried.has(id));
    if (looking.length > 0) {
      const now = yield* Clock.currentTimeMillis;
      yield* Effect.forEach(looking, ({ id }) => ask(store.setNext(id, now)), { discard: true });
      looking.forEach(({ id }) => hurried.add(id));
      yield* stir;
    }
    const groups = new Map<string, { hearer: ThreadId | undefined; standing: Standing; ids: Array<AutomationId> }>();
    for (const one of back.filter(({ trigger }) => trigger._tag !== "Comes")) {
      const hearer = yield* hearerOf(one);
      const key = JsonText.of([hearer ?? null, one.standing]);
      const group = groups.get(key) ?? { hearer, standing: one.standing, ids: [] };
      group.ids.push(one.id);
      groups.set(key, group);
    }
    yield* Effect.forEach(
      groups.values(),
      ({ hearer, standing, ids: its }) =>
        tellTogether(hearer, standing, its).pipe(
          Effect.catchTag("RowBroken", Effect.die),
          atomically,
          orDieAway,
          // Such as a model that is turned off. It is tried again.
          Effect.catchTag(["NotFound", "Rejected"], (error) =>
            Effect.logWarning("A thread was not told what automations missed", { threadId: hearer, error }),
          ),
        ),
      { discard: true },
    );
  });

  let shown = "";
  /** The app is told of those that are paused since, or not any more: nothing of that is in their tables. */
  const tellApp = Effect.gen(function* () {
    const paused = yield* pausedAmong((yield* ask(store.list)).filter(({ isOn }) => isOn));
    const now = JsonText.of([...paused]);
    if (now !== shown) {
      shown = now;
      yield* tell(TOPICS.automations);
    }
  });

  return {
    pausedAmong,
    /** Whether it is to do nothing now. It takes note that it did not, `count` times. Within a transaction. */
    passes: Effect.fnUntraced(function* (
      automation: StoredAutomation,
      at: number,
      count: number,
    ): Effect.fn.Return<boolean, SqlError.SqlError | RowBroken> {
      const isPaused = (yield* pausedAmong([automation])).size > 0;
      if (isPaused) {
        hurried.delete(automation.id);
        yield* store.miss(automation.id, at, count);
      }
      return isPaused;
    }),
    /** Tells of all that came into what one looks at while it was paused. Within a transaction. */
    tellCame: Effect.fnUntraced(function* (automation: Missing, cause: string, news: ReadonlyArray<Thing>) {
      const { id, title, prompt, standing, missed } = automation;
      const hearer = yield* hearerOf(automation);
      if (hearer !== undefined && news.length > 0) {
        const body = JsonText.of(news.map(({ about }) => about));
        yield* work.send(hearer, `${id}:missed:${missed.since}`, {
          text: [
            `“${title}” did not look while ${WHY}. ${news.length} new came in since ${Iso.minute(missed.since)} UTC, and nobody was told of them: they are below. From now on it goes on by itself.`,
            `For each of them it would have said: ${Excerpt.start(prompt, LONGEST_PROMPT)}`,
            DECIDE,
          ].join("\n\n"),
          request: { cause, headers: {}, body: Excerpt.clip(body, WHOLE_BODY), isCut: body.length > WHOLE_BODY },
          standing,
        });
      }
      if (news.length > 0) {
        yield* noteMissed({ ...automation, missed: { ...missed, count: news.length } });
      } else {
        yield* store.forgetMissed(id);
      }
    }),
    /** Tells what was missed as soon as that is over, for as long as the server runs. `stir` has those run that are due. */
    work: Effect.fnUntraced(function* (stir: Effect.Effect<void>) {
      const news = yield* Queue.sliding<void>(1);
      yield* threads.putAways.pipe(
        Stream.runForEach(() => Queue.offer(news, undefined)),
        Effect.forkScoped({ startImmediately: true }),
      );
      return yield* keepLooking({
        round: Effect.andThen(tellMissed(stir), tellApp).pipe(Effect.as(LOOK_AGAIN)),
        news: Queue.take(news),
        broken: "It was not told what automations missed",
        afterBroken: LOOK_AGAIN,
      });
    }),
  };
});
export type Pausing = Effect.Success<ReturnType<typeof makePausing>>;

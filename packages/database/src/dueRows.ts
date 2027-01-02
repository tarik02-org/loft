import { keepLooking } from "@loft/utils/keepLooking";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";

import { isOutage } from "./statements.ts";
import { ask, makeAtomically, orDieAway } from "./Store.ts";
import type { Stored } from "./Store.ts";

/** Others may have changed what is due, or the clock may have been set. */
const LOOK_AGAIN_MS = 60_000;
const AFTER_FAILURE = "5 seconds";

/** Rows with a time in one of their columns, at which something is to be done for each. */
interface DueRows<Id, Done> {
  /** Those whose time has come, the earliest first. */
  readonly due: (now: number) => Stored<ReadonlyArray<Id>>;
  /** When that of the next one comes. */
  readonly nextAfter: (time: number) => Stored<number | undefined>;
  /**
   * Does it for one, within a transaction. Another server may be at the same, so it locks the row first and looks whether
   * it is still due then, and before it ends it writes the next time: so it is done once, also if a server stops in the
   * middle. Answers with what was done, or nothing if there was nothing to do.
   */
  readonly run: (id: Id, now: number) => Stored<Done | undefined>;
  /** Goes on to the next time of one that broke, so that it is not tried for ever. Within a transaction of its own. */
  readonly passOver: (id: Id, now: number) => Stored<void>;
  /** What the log says of one that broke, and by which fields. */
  readonly broken: { readonly message: string; readonly fieldsOf: (id: Id) => Readonly<Record<string, string>> };
}

/** Has something done for each row at its time: once, however many servers there are and whenever one of them stops. */
export const makeDueRows = Effect.fn("makeDueRows")(function* <Id, Done>({
  due,
  nextAfter,
  run,
  passOver,
  broken: { message, fieldsOf },
}: DueRows<Id, Done>) {
  const atomically = yield* makeAtomically();
  /** Says that something may be due earlier than was known. */
  const stirred = yield* Queue.sliding<void>(1);

  const look = Effect.fnUntraced(function* (after: (done: Done) => Effect.Effect<unknown>) {
    const all: Array<Done> = [];
    const now = yield* Clock.currentTimeMillis;
    for (const id of yield* ask(due(now))) {
      const done = yield* Clock.currentTimeMillis.pipe(
        Effect.flatMap((at) => orDieAway(atomically(run(id, at)))),
        // One that breaks must not keep the others waiting.
        Effect.catchDefect((defect) =>
          isOutage(defect)
            ? Effect.die(defect)
            : Effect.logError(message, { ...fieldsOf(id), defect }).pipe(
                Effect.andThen(orDieAway(atomically(passOver(id, now)))),
                Effect.as(undefined),
              ),
        ),
      );
      if (done !== undefined) {
        all.push(done);
        yield* after(done);
      }
    }
    // Not of what was due already: that is done, or cannot be read, or another process has it.
    return { done: all, next: yield* ask(nextAfter(now)) };
  });

  return {
    /** To be called once something may be due earlier than before. */
    stir: Effect.asVoid(Queue.offer(stirred, undefined)),
    /**
     * Does all that is due, one after another, each time with `after` once that is stored. Answers with what was done, and
     * when the next is due.
     */
    look,
    /** The same again and again, for as long as the server runs. */
    work: (after: (done: Done) => Effect.Effect<unknown>) =>
      keepLooking({
        round: Effect.gen(function* () {
          const { next = Infinity } = yield* look(after);
          return 1 + Math.min(LOOK_AGAIN_MS, Math.max(0, next - (yield* Clock.currentTimeMillis)));
        }),
        news: Queue.take(stirred),
        broken: "What is due was not looked for",
        afterBroken: AFTER_FAILURE,
      }),
  };
});

import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import type { ThreadId } from "@loft/domain/Thread";
import { Threads } from "@loft/plugin/server/Threads";
import { Work } from "@loft/plugin/server/Work";
import * as Effect from "effect/Effect";

import { ChatStore } from "./ChatStore.ts";
import { reminderOf } from "./notes.ts";
import type { makeNoting } from "./noting.ts";
import type { Settled } from "./outbox.ts";
import { sentFrom } from "./sentAs.ts";
import type { Statuses } from "./statuses.ts";
import { hasUnread } from "./store/ties.ts";
import type { Tie } from "./store/ties.ts";
import type { Told, TurnNow } from "./telling.ts";

interface DebtsOptions {
  readonly threadId: ThreadId;
  readonly noting: Effect.Success<ReturnType<typeof makeNoting>>;
  readonly statuses: Statuses;
}

/** Whether somebody there waits for the agent. */
export const isWaitedFor = (tie: Tie): boolean => tie.owes !== null || hasUnread(tie);

/**
 * What the agent of a thread owes to its places. It owes an answer once a message has reached it, until it says something
 * there or that it says nothing. If a turn ends without either, it is reminded once, and after that it is silent.
 */
export const makeDebts = Effect.fn("makeDebts")(function* ({ threadId, noting, statuses }: DebtsOptions) {
  const store = yield* ChatStore;
  const threads = yield* Threads;
  const work = yield* Work;
  const atomically = yield* makeAtomically();
  const ties = ask(store.ties.ofThread(threadId));

  const fallSilent = ({ reached }: Tie) =>
    reached === null ? Effect.void : store.replies.addSilence(threadId, reached);

  /** Answers whether it is reminded. If it cannot be, nothing is owed any more. */
  const remind = (tie: Tie, turn: TurnNow) =>
    Effect.gen(function* () {
      const isTold = yield* noting.note(turn, `remind:${tie.reached ?? ""}`, reminderOf(tie), tie);
      yield* store.ties.owes(tie.id, isTold ? "reminded" : null, turn.ordinal);
      yield* isTold ? Effect.void : fallSilent(tie);
      return isTold;
    }).pipe(atomically, orDieAway);

  /** What becomes of the messages from there that have not come to the agent. */
  const unreadIn = Effect.fnUntraced(function* ({ unread }: Tie) {
    const { coming, stopped } = yield* work.unread(
      threadId,
      unread.flatMap((one) => sentFrom(one)?.key ?? []),
    );
    return coming > 0 ? "coming" : stopped > 0 ? "stopped" : "lost";
  });

  return {
    reached: Effect.fnUntraced(function* (sentAs: string, turn: TurnNow) {
      const from = sentFrom(sentAs);
      const tie = (yield* ties).find(({ id }) => id === from?.tie);
      if (tie !== undefined) {
        yield* ask(store.ties.reached(tie.id, sentAs, turn.ordinal));
        yield* statuses.show(tie);
      }
    }),

    /** By one message of the agent. Within a transaction. */
    pay: Effect.fnUntraced(function* (turn: TurnNow, { answered, isSilent }: Pick<Settled, "answered" | "isSilent">) {
      for (const tie of yield* store.ties.ofThread(threadId)) {
        const isPaid = answered.some(({ id }) => id === tie.id) || (isSilent && turn.places.includes(tie.id));
        yield* isPaid ? store.ties.pays(tie.id, turn.ordinal) : Effect.void;
      }
    }),

    /** Once a turn that was from a place is over. `hasFailed` says whether the service there has refused an answer. */
    settle: Effect.fnUntraced(function* (
      tie: Tie,
      { turn, how }: Pick<Extract<Told, { readonly _tag: "Over" }>, "turn" | "how">,
      hasFailed: boolean,
    ) {
      // The agent will be at that one in another turn, and is not done here.
      const end = (as: Parameters<Statuses["end"]>[1]) => (hasUnread(tie) ? Effect.void : statuses.end(tie, as));
      if (how !== "done") {
        yield* ask(store.ties.owes(tie.id, null, turn.ordinal));
        return yield* end(how);
      }
      switch (tie.owes) {
        case "answer":
          return yield* (yield* remind(tie, turn)) ? Effect.void : end("said");
        case "reminded":
          // It is told of its last turn again as long as that is the last one.
          if (turn.ordinal <= (tie.owesTurn ?? 0)) {
            return undefined;
          }
          yield* Effect.andThen(fallSilent(tie), store.ties.owes(tie.id, null, turn.ordinal)).pipe(
            atomically,
            orDieAway,
          );
          break;
        case null:
          break;
      }
      return yield* end(hasFailed ? "refused" : "said");
    }),

    /**
     * Whether nothing is to come any more that would have the agent say something here. `isResting` looks whether the
     * agent has begun with something meanwhile.
     */
    areOver: Effect.fnUntraced(function* <E, R>(isResting: Effect.Effect<boolean, E, R>) {
      const { held = 0 } = yield* threads.get(threadId);
      let areOver = true;
      for (const tie of yield* ties) {
        const { awaited } = tie;
        if (awaited === null || sentFrom(awaited) === undefined) {
          continue;
        }
        if (hasUnread(tie)) {
          const became = yield* unreadIn(tie);
          // One that does not wait any more has come to the agent just now, or never will.
          if (became === "coming" || !(yield* isResting)) {
            areOver = false;
            continue;
          }
          yield* became === "stopped"
            ? statuses.end(tie, "stopped")
            : Effect.andThen(
                Effect.logWarning("A message from a chat never came to its agent", {
                  threadId,
                  table: "ties",
                  row: tie.id,
                }),
                statuses.end(tie, "said"),
              );
        }
        areOver = (yield* ask(store.ties.answered(tie.id, awaited))) && areOver;
      }
      if (held === 0 && (yield* noting.isOnItsWay)) {
        return false;
      }
      // Whoever was to be reminded in a turn that never began is not waited for.
      for (const tie of (yield* ties).filter(({ owes }) => owes !== null)) {
        yield* ask(store.ties.owes(tie.id, null, tie.owesTurn ?? 0));
        yield* statuses.end(tie, "said");
      }
      return areOver;
    }),
  };
});

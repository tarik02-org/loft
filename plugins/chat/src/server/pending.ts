import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import type { Stored } from "@loft/database/Store";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import type { ChatConnection } from "../contract/Connections.ts";
import { ChatStore } from "./ChatStore.ts";
import type { Line } from "./lines.ts";
import { retract } from "./retracting.ts";
import type { PendingReply, Reaction, ReplyId } from "./store/replies.ts";
import { threadAt } from "./store/ties.ts";
import type { Tie, TieId } from "./store/ties.ts";
import type { makeWriting, Outcome } from "./writing.ts";

/** How far back the rest of a reply is looked for. */
const MOST_STRAYS = 50;
/** Why one is not there that never will be, for people. */
export const MISSED = {
  failed: "The chat did not take it.",
  unread: "It could not be read where it stands.",
} as const satisfies Record<Exclude<Outcome, "sent" | "waiting">, string>;

type Writes = Effect.Success<ReturnType<typeof makeWriting>>;

export interface PendingOptions {
  readonly threadId: ThreadId;
  readonly lineOf: (tie: Tie) => Effect.Effect<Line | undefined>;
  readonly post: Writes["post"];
  readonly forward: Writes["forward"];
  readonly react: Writes["react"];
  /** Says of one that waited that its place will not get it. */
  readonly missed: (id: ReplyId, tie: Tie, how: keyof typeof MISSED) => Stored<void>;
}

/**
 * What a thread has said and its places have not taken, or what is to be taken back there. Until that is done nothing else
 * is written in the place, so that each gets all in the order in which it was said.
 */
export const makePending = Effect.fn("makePending")(function* ({
  threadId,
  lineOf,
  post,
  forward,
  react,
  missed,
}: PendingOptions) {
  const store = yield* ChatStore;
  const atomically = yield* makeAtomically();
  const ties = ask(store.ties.ofThread(threadId));
  /** Where a server died as it wrote: more may be there than it could write down. */
  const wereWritten = (yield* ties).filter(({ isWriting, isFirst }) => isWriting && !isFirst).map(({ id }) => id);
  let withStrays = new Set(wereWritten);
  let blocked: ReadonlySet<TieId> = new Set();

  /** Messages of the bot since somebody wrote last, that nobody wrote down: they landed as their server died. */
  const areStraysGone = Effect.fnUntraced(function* (tie: Tie, { adapter }: ChatConnection) {
    if (!adapter.descriptor.capabilities.has("history")) {
      return true;
    }
    const own = yield* adapter.history(threadAt(tie.place), { direction: "backward" }).pipe(
      Stream.takeWhile(({ id }) => id !== tie.lastId),
      Stream.take(MOST_STRAYS),
      Stream.filter(({ author }) => author.isSelf),
      Stream.map(({ id }) => id),
      Stream.runCollect,
      Effect.catchTag("ChatError", (error) => Effect.succeed(error.retry === "denied" ? [] : undefined)),
    );
    if (own === undefined) {
      return false;
    }
    const strays = yield* ask(store.written.unknown(tie.connectionId, tie.place, own));
    return (yield* retract(adapter, tie.id, tie.place, strays)).length === 0;
  });

  /** Answers whether there is nothing more to do with it. */
  const bring = Effect.fnUntraced(function* (reply: PendingReply, tie: Tie) {
    const { id, isGone, place, posted, text, answers, forwards, reaction } = reply;
    const line = yield* lineOf(tie);
    if (line === undefined || (yield* retract(line.connection.adapter, tie.id, place, posted)).length > 0) {
      return false;
    }
    const to = { id, tie, place, answers: answers ?? undefined };
    const reacts = (one: Reaction) =>
      answers === null ? Effect.succeed("failed" as const) : react(to, line, answers.mark, one);
    if (isGone) {
      // What was put there and is not meant any more.
      if (reaction !== null && (yield* reacts({ ...reaction, isBack: !reaction.isBack })) === "waiting") {
        return false;
      }
      yield* ask(store.replies.remove(id));
      return true;
    }
    yield* ask(store.replies.posted(id, []));
    const outcome = yield* reaction !== null
      ? reacts(reaction)
      : forwards === null
        ? post(to, line, text)
        : forward(to, line, forwards);
    if (outcome === "sent") {
      yield* ask(store.replies.ends(id, null));
    } else if (outcome !== "waiting") {
      yield* Effect.andThen(
        store.replies.ends(id, MISSED[outcome]),
        reaction === null ? missed(id, tie, outcome) : Effect.void,
      ).pipe(atomically, orDieAway);
    }
    return outcome !== "waiting";
  });

  return {
    isBlocked: (tie: TieId) => blocked.has(tie),
    block: (tie: TieId) => {
      blocked = new Set([...blocked, tie]);
    },
    /** What was on its way as a server died may have landed only now. */
    lookForStraysAgain: Effect.sync(() => {
      withStrays = new Set(wereWritten);
    }),
    /**
     * Brings all of it, as far as the services take it now. Answers whether nothing is left. `notStored` are places of
     * what the agent has just said and is not among the rest yet.
     */
    deliver: Effect.fnUntraced(function* (notStored: ReadonlyArray<TieId>) {
      const all = yield* ties;
      const stuck = new Set<TieId>();
      for (const tie of all.filter(({ id }) => withStrays.has(id))) {
        const line = yield* lineOf(tie);
        if (line !== undefined && (yield* areStraysGone(tie, line.connection))) {
          withStrays.delete(tie.id);
        } else {
          stuck.add(tie.id);
        }
      }
      for (const reply of yield* ask(store.replies.pending(threadId))) {
        // Its place may go to another thread by now.
        const tie = all.find(({ id }) => id === reply.tieId) ?? (yield* ask(store.ties.get(reply.tieId)));
        if (tie !== undefined && (stuck.has(tie.id) || !(yield* bring(reply, tie)))) {
          stuck.add(tie.id);
        }
      }
      blocked = new Set([...stuck, ...notStored]);
      return blocked.size === 0;
    }),
  };
});

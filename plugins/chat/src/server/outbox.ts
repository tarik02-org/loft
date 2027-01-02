import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import type { Stored } from "@loft/database/Store";
import * as Effect from "effect/Effect";

import type { ThreadId } from "@loft/domain/Thread";
import { withPlainMentions } from "@loft/domain/Mention";
import * as Excerpt from "@loft/utils/Excerpt";
import { withOnly } from "./calling.ts";
import { ChatStore } from "./ChatStore.ts";
import type { Line } from "./lines.ts";
import { missedBy } from "./notes.ts";
import { makePending, MISSED } from "./pending.ts";
import type { PendingOptions } from "./pending.ts";
import type { Statuses } from "./statuses.ts";
import { sentFrom } from "./sentAs.ts";
import type { NewReply, ReplyId, ReplyState } from "./store/replies.ts";
import type { Tie } from "./store/ties.ts";
import type { OpenPlace } from "./firstPlaces.ts";
import { givenIn } from "./telling.ts";
import type { SaidReply, TurnNow } from "./telling.ts";
import { targetOf } from "./targets.ts";
import type { Target } from "./targets.ts";
import { makeWriting } from "./writing.ts";
import type { Outcome, Writing } from "./writing.ts";

type Place = Extract<Target, { readonly _tag: "Place" }>;

/** A reply in the message that the agent writes now. */
type Going =
  /** It is for nobody, may not go there, or waits until its place takes something. */
  | ({ readonly _tag: "Held"; readonly target: Target } & Pick<NewReply, "answers" | "forwards">)
  | { readonly _tag: "Writing"; readonly target: Place; readonly id: ReplyId; readonly writing: Writing }
  | { readonly _tag: "Written"; readonly target: Place; readonly id: ReplyId; readonly outcome: Outcome };

/** Of a reply, so that the agent of another thread knows what it was about. */
const LONGEST_BEGINNING = 120;
const beginningOf = (text: string): string => Excerpt.start(Excerpt.line(withPlainMentions(text)), LONGEST_BEGINNING);

/** One of an agent's messages that is whole, and what became of what it said to places. */
export interface Settled {
  readonly answered: ReadonlyArray<Tie>;
  readonly isSilent: boolean;
  readonly refusals: ReadonlyArray<Pick<Extract<Target, { readonly _tag: "Refused" }>, "why" | "called" | "name">>;
}

/** What is stored of a reply once the message that it is in is whole; nothing of one to nobody. */
const stateOf = (going: Going, text: string): (ReplyState & Pick<NewReply, "tieId" | "place">) | undefined => {
  const { target } = going;
  switch (target._tag) {
    case "Nobody":
      return undefined;
    case "Refused":
      return target.reason === undefined
        ? { tieId: null, place: null, state: "refused", reason: target.why }
        : { tieId: null, place: null, state: "failed", reason: target.reason };
    case "Place": {
      const to = { tieId: target.tie.id, place: target.place };
      const outcome = going._tag === "Written" ? going.outcome : "waiting";
      switch (outcome) {
        case "sent":
          return { ...to, state: "sent" };
        case "failed":
        case "unread":
          return { ...to, state: "failed", reason: MISSED[outcome] };
        case "waiting":
          return { ...to, state: "waiting", text };
      }
    }
  }
};

interface OutboxOptions {
  readonly threadId: ThreadId;
  readonly lineOf: (tie: Tie) => Effect.Effect<Line | undefined>;
  readonly statuses: Statuses;
  readonly missed: PendingOptions["missed"];
  /** Where the thread may write, as things are now. */
  readonly places: Effect.Effect<ReadonlyArray<OpenPlace>>;
}

/**
 * Brings what one thread says to its places: at once, as it is written, or later where a service does not take it now.
 * No place keeps another one waiting, and each gets its replies in the order in which they were said.
 */
export const makeOutbox = Effect.fn("makeOutbox")(function* ({
  threadId,
  lineOf,
  statuses,
  missed,
  places,
}: OutboxOptions) {
  const store = yield* ChatStore;
  const atomically = yield* makeAtomically();
  const { write, post, forward, react, hasFailedIn } = yield* makeWriting(statuses, lineOf);
  const pending = yield* makePending({ threadId, lineOf, post, forward, react, missed });
  /** By their numbers in the message. */
  const going = new Map<number, Going>();

  /** As far as they are connected now. It is looked at again as something goes out. */
  const isWithinZone = (all: ReadonlyArray<Tie>) =>
    Effect.map(Effect.forEach(all, lineOf), (lines) => {
      const zones = lines.flatMap((line) => (line === undefined ? [] : [line.connection.zoneId]));
      return new Set(zones).size <= 1;
    });

  /** What the agent was told last from there, in a turn that is from there. */
  const lastFrom = Effect.fnUntraced(function* ({ tie, place }: Place, turn: TurnNow) {
    const from = tie.reached === null ? undefined : sentFrom(tie.reached);
    return from === undefined || place !== tie.place || !turn.places.includes(tie.id)
      ? undefined
      : yield* ask(store.marks.heardAs(tie.id, from.message));
  });

  /** Where a reply goes, and to which message: the one that it names, or else the one that the agent answers there. */
  const find = Effect.fnUntraced(function* (reply: SaidReply, turn: TurnNow) {
    const names = reply.forwards ?? (reply.on === undefined ? [] : [reply.on]);
    const marked = (yield* Effect.forEach(names, (name) => ask(store.marks.named(name)))).filter(
      (one) => one !== undefined,
    );
    const all = yield* places;
    const target = targetOf(reply, turn, all, marked);
    if (target._tag !== "Place") {
      return { target, answers: undefined, forwards: undefined };
    }
    if (reply.forwards !== undefined) {
      const from = all.filter(({ id }) => marked.some(({ tieId }) => tieId === id));
      const isOver = !(yield* isWithinZone([target.tie, ...from]));
      const kept: Target = {
        _tag: "Refused",
        why: `Nothing is forwarded from one zone into another, so nothing went to "${target.tie.name}".`,
        called: target.tie.called,
        name: target.tie.name,
        reason: "It is in another zone.",
      };
      return { target: isOver ? kept : target, answers: undefined, forwards: marked };
    }
    const [named] = marked;
    if (reply.reaction !== undefined) {
      const mark = named ?? (yield* lastFrom(target, turn));
      const which: Target = {
        _tag: "Refused",
        why: "Say with `on` which message the reaction is for.",
        called: target.tie.called,
        name: target.tie.name,
      };
      return mark === undefined
        ? { target: which, answers: undefined, forwards: undefined }
        : { target, answers: { mark, isSure: true, quote: null }, forwards: undefined };
    }
    if (named !== undefined) {
      return { target, answers: { mark: named, isSure: true, quote: reply.quote ?? null }, forwards: undefined };
    }
    const mark = yield* lastFrom(target, turn);
    return {
      target,
      answers: mark === undefined ? undefined : { mark, isSure: false, quote: null },
      forwards: undefined,
    };
  });

  const deliver = Effect.suspend(() =>
    pending.deliver(
      [...going.values()].flatMap((one) =>
        one._tag === "Written" && one.outcome === "waiting" ? [one.target.tie.id] : [],
      ),
    ),
  );

  const finish = Effect.fnUntraced(function* (nth: number) {
    const one = going.get(nth);
    if (one?._tag !== "Writing") {
      return one;
    }
    const { id, target, writing } = one;
    const written = { _tag: "Written", id, target, outcome: yield* writing.end } as const;
    going.set(nth, written);
    if (written.outcome === "waiting") {
      pending.block(target.tie.id);
    }
    return written;
  });

  /** Of one that its service does not take, for the agent. */
  const whyUntaken = Effect.fnUntraced(function* (one: Going, { reaction }: SaidReply) {
    if (one._tag !== "Written" || one.outcome === "sent" || one.outcome === "waiting") {
      return undefined;
    }
    const { tie } = one.target;
    if (reaction === undefined) {
      return { why: missedBy(tie.name, one.outcome), called: tie.called, name: tie.name };
    }
    const reacting = yield* (yield* lineOf(tie))?.connection.reacting ?? Effect.undefined;
    const may = reacting === undefined ? "There can be no reactions there now" : `There one can use: ${reacting.kinds}`;
    return {
      why: `The reaction ${reaction.emoji} was not taken in "${tie.name}". ${may}. If it matters, say it in words.`,
      called: tie.called,
      name: tie.name,
    };
  });

  return {
    begins: Effect.fnUntraced(function* (nth: number, reply: SaidReply, turn: TurnNow) {
      const { target, answers, forwards } = yield* find(reply, turn);
      const line = target._tag === "Place" && !pending.isBlocked(target.tie.id) ? yield* lineOf(target.tie) : undefined;
      if (target._tag !== "Place" || line === undefined) {
        going.set(nth, { _tag: "Held", target, answers, forwards });
        return;
      }
      const { tie, place } = target;
      const { reaction } = reply;
      const what = { answers, forwards, reaction, begins: beginningOf(reply.text) };
      const id = yield* ask(
        store.replies.add({ threadId, tieId: tie.id, place, position: null, nth, state: "writing", ...what }),
      );
      const to = { id, tie, place, answers };
      const isAtOnce = reaction !== undefined && answers !== undefined;
      if (!isAtOnce && forwards === undefined) {
        going.set(nth, { _tag: "Writing", target, id, writing: yield* write(to, line, givenIn(turn)) });
        return;
      }
      const outcome = yield* isAtOnce ? react(to, line, answers.mark, reaction) : forward(to, line, forwards ?? []);
      going.set(nth, { _tag: "Written", target, id, outcome });
      if (outcome === "waiting") {
        pending.block(tie.id);
      }
    }),
    text: Effect.fnUntraced(function* (nth: number, text: string) {
      const one = going.get(nth);
      yield* one?._tag === "Writing" ? one.writing.add(text) : Effect.void;
    }),
    ends: (nth: number) => Effect.asVoid(finish(nth)),
    /** The agent says something else than these from one on. */
    anew: Effect.fnUntraced(function* (from: number) {
      for (const nth of [...going.keys()].filter((number) => number >= from)) {
        const one = going.get(nth);
        yield* one?._tag === "Writing" ? one.writing.drop : Effect.void;
        yield* one === undefined || one._tag === "Held" ? Effect.void : ask(store.replies.gone(one.id));
        going.delete(nth);
      }
      yield* deliver;
    }),
    /** To be done with what `keep` stores beside it, and before anything else is told. */
    whole: Effect.fnUntraced(function* (
      { position }: { readonly position: number },
      replies: ReadonlyArray<SaidReply>,
      turn: TurnNow,
      keep: (settled: Settled) => Stored<void>,
    ) {
      const all: Array<{ readonly one: Going; readonly nth: number; readonly reply: SaidReply }> = [];
      for (const [nth, reply] of replies.entries()) {
        const one = (yield* finish(nth)) ?? { _tag: "Held" as const, ...(yield* find(reply, turn)) };
        // An empty one is none, unless it is to nobody.
        if (
          reply.text !== "" ||
          reply.forwards !== undefined ||
          reply.reaction !== undefined ||
          one.target._tag === "Nobody"
        ) {
          all.push({ one, nth, reply });
        }
      }
      const rows = all.flatMap(({ one, nth, reply }) => {
        const state = stateOf(one, withOnly(reply.text, givenIn(turn)));
        const { answers, forwards } = one._tag === "Held" ? one : { answers: undefined, forwards: undefined };
        const begins = beginningOf(reply.text);
        const what = { answers, forwards, reaction: reply.reaction, begins };
        return state === undefined ? [] : [{ one, row: { ...state, threadId, position, nth, ...what } }];
      });
      const untaken = yield* Effect.forEach(all, ({ one, reply }) => whyUntaken(one, reply));
      yield* Effect.gen(function* () {
        for (const { one, row } of rows) {
          yield* one._tag === "Written" ? store.replies.became(one.id, row) : Effect.asVoid(store.replies.add(row));
        }
        const targets = all.map(({ one }) => one.target);
        yield* keep({
          // Taking something back says nothing to anybody. Of a text that it did not take, the chat says so itself.
          answered: all.flatMap(({ one: { target }, reply: { reaction } }, index) =>
            target._tag === "Place" && (reaction === undefined || (untaken[index] === undefined && !reaction.isBack))
              ? [target.tie]
              : [],
          ),
          isSilent: targets.some(({ _tag }) => _tag === "Nobody"),
          refusals: [
            ...targets.filter((target) => target._tag === "Refused"),
            ...untaken.filter((one) => one !== undefined),
          ],
        });
      }).pipe(atomically, orDieAway);
      going.clear();
      yield* rows.some(({ row }) => row.state === "waiting") ? deliver : Effect.void;
    }),
    /** All that waits, as far as the services take it now. Answers whether nothing is left. */
    deliver,
    /** The same once the agent rests. */
    deliverLast: Effect.andThen(pending.lookForStraysAgain, deliver),
    hasFailedIn,
  };
});

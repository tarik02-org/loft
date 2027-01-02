import { isGoingOn, isMessage } from "@loft/domain/Thread";
import type { Cursor, ItemHead, ThreadEvent, Turn, TurnState, UserItem } from "@loft/domain/Thread";
import { mentionsIn, renderMention } from "@loft/domain/Mention";
import { withMentionLinks } from "@loft/domain/mentionTags";
import { writerOf } from "@loft/domain/Speaker";
import { isToAgent, NOBODY, repliesIn } from "@loft/domain/replies";
import type { Reply } from "@loft/domain/replies";
import * as Arr from "effect/Array";
import * as Schema from "effect/Schema";

import { CHAT } from "../contract/Chat.ts";
import { isRefusal } from "./notes.ts";

// What a thread says to places outside, worked out from what happens there. It asks nobody and writes nothing. Whether a
// reply may go where the agent wants it is for `speaking.ts` to say.

/** What is known of a turn from its messages. It is kept with the cursor, as these are not read again. */
export const Begun = Schema.Struct({
  ordinal: Schema.Int,
  /** Whether the person wrote something in it, in the app or somewhere else. */
  hasPerson: Schema.Boolean,
  /** `sentAs` of the last message in it from a chat. */
  lastSentAs: Schema.NullOr(Schema.String),
  /** Set where its agent only goes on, for as long as nothing else comes: then its places are those of the turn before. */
  isGoingOn: Schema.optionalKey(Schema.Literal(true)),
  /** Set where the person has said nothing in it, but its agent goes on with work of theirs that was not done yet. */
  isPersonsWork: Schema.optionalKey(Schema.Literal(true)),
  /** Set once its agent was told that something was not sent, until somebody asks for something. */
  isCorrecting: Schema.optionalKey(Schema.Literal(true)),
  /** Links to people and such that the person has written in the thread, until then: whom they name, an answer may call. */
  given: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type Begun = typeof Begun.Type;

export interface TurnNow extends Begun {
  /** The places that it is from, by their keys. */
  readonly places: ReadonlyArray<string>;
  /** Whether nobody else than the person has a hand in it. */
  readonly isPersonsAlone: boolean;
}

/** Whether nobody but the person has said what is done in a turn, and they have said something in it. */
export const isPersonsOwn = ({ hasPerson, isPersonsAlone }: TurnNow): boolean => hasPerson && isPersonsAlone;

/**
 * Whether it may write where nobody has asked it: only what the person began, or what goes on by itself, such as an
 * automation. What somebody else said in a chat, or what is read there, brings nothing out of the place that it is in.
 */
export const mayWriteFirst = ({ hasPerson, isPersonsAlone, isGoingOn: goesOn, places }: TurnNow): boolean =>
  isPersonsAlone && (hasPerson || goesOn === true || places.length === 0);

/**
 * Whether it may write to the person alone, in a chat that nobody else reads: only what the person has asked for, also
 * where that takes several turns.
 */
export const mayWriteToPerson = ({ hasPerson, isPersonsAlone, isPersonsWork }: TurnNow): boolean =>
  isPersonsAlone && (hasPerson || isPersonsWork === true);

/** Whom an answer may call by name: nobody at the word of somebody else, whoever was named before. */
export const givenIn = ({ isPersonsAlone, given = [] }: TurnNow): ReadonlyArray<string> =>
  isPersonsAlone ? given : [];

/** What an agent says to somebody, with links of Loft as it wrote them, and one for each of its mentions. */
export type SaidReply = Pick<Reply, "to" | "isInChannel" | "on" | "quote" | "forwards" | "reaction" | "text">;

/** A reply is known by its number in what the agent is writing, from 0 on. */
export type Told =
  /** A message from a place has come to its agent. */
  | { readonly _tag: "Reached"; readonly sentAs: string; readonly turn: TurnNow }
  /** With its first words, that follow. */
  | { readonly _tag: "Begins"; readonly nth: number; readonly reply: SaidReply; readonly turn: TurnNow }
  | { readonly _tag: "Text"; readonly nth: number; readonly text: string }
  | { readonly _tag: "Ends"; readonly nth: number }
  /** What was said of it, and of all behind it, is not so: the agent began anew. */
  | { readonly _tag: "Anew"; readonly from: number }
  /** All up to there is told. */
  | { readonly _tag: "Passed"; readonly cursor: Cursor; readonly turn: TurnNow }
  /** What was being written is whole with these, and all up to the cursor is told. */
  | {
      readonly _tag: "Whole";
      readonly cursor: Cursor;
      readonly replies: ReadonlyArray<SaidReply>;
      readonly turn: TurnNow;
    }
  | { readonly _tag: "Over"; readonly turn: TurnNow; readonly how: Exclude<TurnState, "running"> }
  /** The agent rests. */
  | { readonly _tag: "Rests" };

interface Writing extends SaidReply {
  readonly isEnded: boolean;
}

export interface Telling {
  /** Up to where all is told. */
  readonly cursor: Cursor | null;
  /** The last item that was read. What an agent does says nothing to anybody, and the cursor is not kept for it. */
  readonly seen: Cursor | null;
  readonly turn: TurnNow | undefined;
  /** What was handed on of what is being written. */
  readonly writing: ReadonlyArray<Writing>;
  /**
   * The last that was said was cut off, as its server died or somebody stopped the agent. It counts only if nothing comes
   * after it: an agent that goes on says it anew, and from the beginning.
   */
  readonly cut: { readonly text: string; readonly cursor: Cursor } | undefined;
}

export const begun = (cursor: Cursor | null, turn: Begun | null): Telling => ({
  cursor,
  seen: cursor,
  turn: turn === null ? undefined : { ...turn, places: [], isPersonsAlone: false },
  writing: [],
  cut: undefined,
});

/** Without a link at its end that may go on: links of Loft become something else there, and half a one cannot. */
const withoutHalfLink = (text: string): string => text.replace(/!?\[[^\]\n]*(?:\](?:\([^)\n]*)?)?$/, "");

/** The replies in what an agent wrote, without those to agents of other threads, which Loft gives them itself. */
const saidIn = (text: string, isWhole: boolean) =>
  repliesIn(text, isWhole).flatMap((one) => {
    if (one._tag !== "Reply" || isToAgent(one)) {
      return [];
    }
    const isEnded = isWhole || one.isClosed;
    return [
      {
        to: one.to,
        isInChannel: one.isInChannel,
        on: one.on,
        quote: one.quote,
        forwards: one.forwards,
        reaction: one.reaction,
        text: withMentionLinks(isEnded ? one.text : withoutHalfLink(one.text), isEnded),
        isEnded,
      },
    ];
  });
const isSame = (one: SaidReply, other: SaidReply): boolean =>
  one.to === other.to &&
  one.isInChannel === other.isInChannel &&
  one.on === other.on &&
  one.quote === other.quote &&
  one.forwards?.join(" ") === other.forwards?.join(" ") &&
  one.reaction?.emoji === other.reaction?.emoji &&
  one.reaction?.isBack === other.reaction?.isBack;

/** Of what is before the first turn. */
export const NOWHERE: TurnNow = { ordinal: 0, hasPerson: false, lastSentAs: null, places: [], isPersonsAlone: false };

/** Hands on what is new in what is being written. */
function grown(telling: Telling, text: string, isWhole: boolean): readonly [Telling, ReadonlyArray<Told>] {
  const { writing: before, turn = NOWHERE } = telling;
  const now = saidIn(text, isWhole);
  const parts = before.findIndex((one, nth) => {
    const same = now[nth];
    return (
      same === undefined || !isSame(one, same) || !same.text.startsWith(one.text) || (one.isEnded && !same.isEnded)
    );
  });
  // A model that is asked again begins with nothing. Only once it says something else is what was said wrong.
  const isBehind =
    !isWhole &&
    parts !== -1 &&
    now.length <= parts + 1 &&
    (now[parts] === undefined ||
      (isSame(now[parts], before[parts] ?? now[parts]) && before[parts]?.text.startsWith(now[parts].text) === true));
  if (isBehind) {
    return [telling, []];
  }
  const kept = parts === -1 ? before : before.slice(0, parts);
  const told: Array<Told> = parts === -1 ? [] : [{ _tag: "Anew", from: parts }];
  for (const [nth, { isEnded, ...reply }] of now.entries()) {
    const said = kept[nth];
    if (reply.forwards !== undefined || reply.reaction !== undefined) {
      // It has no words that could grow: it goes as soon as it is all there.
      told.push(...(isEnded && said?.isEnded !== true ? [{ _tag: "Begins" as const, nth, reply, turn }] : []));
      continue;
    }
    const more = reply.text.slice(said?.text.length ?? 0);
    if (more !== "" && (said?.text ?? "") === "") {
      told.push({ _tag: "Begins", nth, reply, turn });
    }
    if (more !== "") {
      told.push({ _tag: "Text", nth, text: more });
    }
    if (isEnded && said?.isEnded !== true && reply.text !== "") {
      told.push({ _tag: "Ends", nth });
    }
  }
  return [{ ...telling, writing: now }, told];
}

/** Ends what is being written, up to a place in the thread. */
function whole(telling: Telling, text: string, cursor: Cursor): readonly [Telling, ReadonlyArray<Told>] {
  const [grownNow, told] = grown(telling, text, true);
  const { writing, turn = NOWHERE } = grownNow;
  return [
    { ...grownNow, cursor, writing: [], cut: undefined },
    [
      ...told,
      {
        _tag: "Whole",
        cursor,
        turn,
        replies: writing.map(({ isEnded: _isEnded, ...reply }) => reply),
      },
    ],
  ];
}
/** Nothing comes after what was cut off, so it is all there is. */
const settledCut = (telling: Telling): readonly [Telling, ReadonlyArray<Told>] =>
  telling.cut === undefined ? [telling, []] : whole(telling, telling.cut.text, telling.cut.cursor);

/** What the person speaks of themselves in a message, and not in words that they pass on. */
const givenBy = ({ text, from, isPersons, note, forwarded }: UserItem): ReadonlyArray<string> =>
  note !== undefined || forwarded !== undefined || (from !== undefined && isPersons !== true)
    ? []
    : mentionsIn(text).flatMap((mention) => (mention.plugin === undefined ? [] : [renderMention(mention)]));

const isFromChat = (sentAs: string | undefined): sentAs is string => sentAs?.startsWith(`${CHAT}:`) === true;

/** Whether an agent goes on by it with what it was at: also where a call or a subagent has ended that it had begun. */
const isOfWorkBefore = (content: ItemHead["content"]): boolean =>
  isGoingOn(content) || content._tag === "Outcome" || (content._tag === "Report" && content.isThread !== true);

/** What comes into a turn may be from somewhere too, and what its agent reads there is to stay there. */
function withComing(telling: Telling, content: ItemHead["content"]): Telling {
  if (telling.turn?.isGoingOn === undefined || !isMessage(content) || isGoingOn(content)) {
    return telling;
  }
  const { isGoingOn: _wasGoingOn, ...turn } = telling.turn;
  return { ...telling, turn };
}

function withItem(
  before: Telling,
  { content, position }: ItemHead,
  branchId: Cursor["branchId"],
): readonly [Telling, ReadonlyArray<Told>] {
  const telling = withComing(before, content);
  const at = { branchId, position };
  if (content._tag === "Assistant") {
    if (content.stopped === true) {
      const [next, told] = grown(telling, content.text, false);
      return [{ ...next, cut: { text: content.text, cursor: at } }, told];
    }
    return whole(telling, content.text, at);
  }
  if (content._tag !== "User" || telling.turn === undefined) {
    return [telling, []];
  }
  const [settled, told] = settledCut(telling);
  const { sentAs } = content;
  const given = givenBy(content);
  const isPerson = writerOf(content) === "person";
  const { isCorrecting, ...known } = telling.turn;
  const isStillCorrecting = isRefusal(content.note) || (isCorrecting === true && !isPerson && !isFromChat(sentAs));
  const turn: TurnNow = {
    ...known,
    ...(isStillCorrecting ? { isCorrecting: true } : {}),
    hasPerson: known.hasPerson || isPerson,
    lastSentAs: isFromChat(sentAs) ? sentAs : telling.turn.lastSentAs,
    ...(given.length === 0 ? {} : { given: Arr.dedupe([...(telling.turn.given ?? []), ...given]) }),
  };
  return [
    { ...settled, cursor: at, turn },
    [
      ...told,
      ...(isFromChat(sentAs) ? [{ _tag: "Reached" as const, sentAs, turn }] : []),
      { _tag: "Passed", cursor: at, turn },
    ],
  ];
}

function withTurn(telling: Telling, turn: Turn, branchId: Cursor["branchId"]): readonly [Telling, ReadonlyArray<Told>] {
  const { ordinal, state, places = [], askedBy } = turn;
  // One that is over may be told of again, and one that it was cut off in goes on.
  const [before, told] = telling.turn?.ordinal === ordinal ? [telling, []] : settledCut(telling);
  const { given, hasPerson = false, isPersonsWork } = before.turn ?? {};
  const [first] = turn.items;
  const known =
    before.turn?.ordinal === ordinal
      ? before.turn
      : {
          ...NOWHERE,
          ordinal,
          ...(given === undefined ? {} : { given }),
          ...(first !== undefined && isGoingOn(first.content) ? { isGoingOn: true as const } : {}),
          ...(first !== undefined && isOfWorkBefore(first.content) && (hasPerson || isPersonsWork === true)
            ? { isPersonsWork: true as const }
            : {}),
        };
  let now: Telling = {
    ...before,
    turn: { ...known, places: places.map(({ key }) => key), isPersonsAlone: askedBy === undefined },
  };
  const all: Array<Told> = [...told];
  const seen = before.seen?.position ?? -1;
  for (const item of turn.items.filter(({ position }) => position > seen)) {
    const [next, more] = withItem(now, item, branchId);
    now = { ...next, seen: { branchId, position: item.position } };
    all.push(...more);
  }
  if (state !== "running" && now.turn !== undefined) {
    const [last, more] = settledCut(now);
    // What the agent had begun to say and did not keep was not said.
    now = { ...last, writing: [] };
    all.push(...more, ...(last.writing.length === 0 ? [] : [{ _tag: "Anew" as const, from: 0 }]), {
      _tag: "Over",
      turn: last.turn ?? now.turn ?? NOWHERE,
      how: state,
    });
  }
  return [now, all];
}

/** What one event of a thread is for places outside. */
export function tellFrom(before: Telling, event: ThreadEvent): readonly [Telling, ReadonlyArray<Told>] {
  switch (event._tag) {
    case "Live":
      return event.live.partial === null ? [before, []] : grown(before, event.live.partial.text, false);
    case "State":
      return [before, event.state === "running" ? [] : [{ _tag: "Rests" }]];
    case "Turns": {
      let now = before;
      const all: Array<Told> = [];
      for (const turn of event.turns) {
        const [next, told] = withTurn(now, turn, event.branchId);
        now = next;
        all.push(...told);
      }
      return [now, all];
    }
  }
}

/** Whether silence is meant. */
export const isSilence = ({ to }: Pick<SaidReply, "to">): boolean => to === NOBODY;

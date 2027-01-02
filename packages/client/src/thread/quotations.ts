import type { Citation, Step } from "@loft/domain/Citation";
import { parseFragmentId } from "@loft/domain/Reference";
import type { Speaker } from "@loft/domain/Speaker";

import type { CitedWords } from "#/thread/cited.ts";

/** Who said something, where and when. */
export interface SaidBy {
  readonly who?: Speaker | undefined;
  /** The thread that it was said in; empty for the one that quotes it. */
  readonly title: string;
  readonly at?: number | undefined;
  /** The place, and after it those where it was handed on. Each one may be gone. */
  readonly places: ReadonlyArray<string>;
  /** Who only handed it on since, and said nothing of it. */
  readonly passedOn: ReadonlyArray<Step>;
}

export interface Said extends SaidBy {
  readonly words: string;
  /** What somebody said of other words as they handed these on. */
  readonly isComment: boolean;
  readonly files?: Citation["files"];
}

/** What somebody said in one message, each with what they quoted there. */
export interface Quotation {
  readonly from: SaidBy;
  readonly parts: ReadonlyArray<{
    /** Nothing if they only quoted something. */
    readonly said?: Said;
    /** The last thing first, down to the words that all of it is about. */
    readonly quoted: ReadonlyArray<Said>;
  }>;
}

type Cited = Omit<CitedWords, "isKnown"> & { readonly id: string };

const threadOf = (place: string | undefined) => parseFragmentId(place ?? "")?.threadId;

/** Whether both were said in the same thread. */
export const isSameThread = ({ places: [one] }: SaidBy, { places: [other] }: SaidBy): boolean =>
  threadOf(one) !== undefined && threadOf(one) === threadOf(other);

/** The same for all parts of a message. One that came in from outside has parts of somebody else. */
function messageOf(id: string | undefined, who: Speaker | undefined): string {
  const place = parseFragmentId(id ?? "");
  return place === undefined ? `${id}` : `${place.threadId}/${place.position}/${who}`;
}

/** All that was said on the way of some words, the last thing first. */
function saidOn({ id, words, files, who, at, thread, way = [] }: Cited): readonly [Said, ...ReadonlyArray<Said>] {
  const from = (index: number) => {
    const next = way.findIndex(({ comment }, later) => later > index && comment !== undefined);
    return {
      places: [...new Set([...way.slice(index).map((step) => step.id), id])],
      passedOn: way.slice(index + 1, next === -1 ? undefined : next),
    };
  };
  const quoted: Said = { who, title: way[0]?.title ?? thread ?? "", at, words, isComment: false, files, ...from(0) };

  const [last, ...before] = way
    .flatMap(({ comment, ...step }, index): ReadonlyArray<Said> =>
      comment === undefined
        ? []
        : [{ who: step.who, title: step.title, at: step.at, words: comment, isComment: true, ...from(index) }],
    )
    .toReversed();
  return last === undefined ? [quoted] : [last, ...before, quoted];
}

/**
 * Quoted words as they are read: who said something last comes first, and what they had quoted is within that. Parts of
 * one message that follow each other are together again.
 */
export function quotationsOf(citations: ReadonlyArray<Cited>): ReadonlyArray<Quotation> {
  const all = citations.map(saidOn);
  const speaking = new Set(all.map(([{ places, who }]) => messageOf(places[0], who)));
  const quotations: Array<Quotation> = [];

  for (const [said, ...before] of all) {
    // It was quoted without a word in a message that says something beside it.
    const index = said.passedOn.findLastIndex(({ id, who }) => speaking.has(messageOf(id, who)));
    const quoting = said.passedOn[index];
    const from: SaidBy =
      quoting === undefined
        ? said
        : {
            who: quoting.who,
            title: quoting.title,
            at: quoting.at,
            places: said.passedOn.slice(index).map(({ id }) => id),
            passedOn: said.passedOn.slice(index + 1),
          };
    const part =
      quoting === undefined
        ? { said, quoted: before }
        : { quoted: [{ ...said, passedOn: said.passedOn.slice(0, index) }, ...before] };

    const last = quotations.at(-1);
    if (last !== undefined && messageOf(last.from.places[0], last.from.who) === messageOf(from.places[0], from.who)) {
      quotations[quotations.length - 1] = { ...last, parts: [...last.parts, part] };
    } else {
      quotations.push({ from, parts: [part] });
    }
  }
  return quotations;
}

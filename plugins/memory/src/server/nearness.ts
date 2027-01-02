import * as Latin from "@loft/utils/Latin";

import type { MemoryLine } from "../Memory.ts";

/** Of a first message: a file that somebody has pasted says no more by its end. */
const LONGEST = 20_000;

const SHORTEST_WORD = 3;
/** Where the ends begin that a word has in Ukrainian and English: `причал` and `причалів` are one. */
const STEM = 5;

const stemsOf = (latin: string): ReadonlySet<string> =>
  new Set(
    (latin.match(/[\p{L}\p{N}]+/gu) ?? [])
      .filter((word) => word.length >= SHORTEST_WORD)
      .map((word) => word.slice(0, STEM)),
  );

/** Each doubling counts, and no single look: a list must not become another one because somebody has read it. */
const oftenRead = (readCount: number): number => (readCount === 0 ? 0 : 1 + Math.floor(Math.log2(readCount)));

/** What one doubling counts, and that it is of this place alone, beside the 1 that the likest has for its words. */
const STEP = 1 / 8;

/** The same order for the same memories, whoever has looked at them since. */
export const inOrder = (a: MemoryLine, b: MemoryLine): number =>
  Number(b.isPinned) - Number(a.isPinned) ||
  b.changedAt - a.changedAt ||
  a.name.localeCompare(b.name, "en") ||
  a.id.localeCompare(b.id, "en");

/**
 * The most useful first, for a thread that begins with such a text: those that have its words, where a word counts more
 * the fewer memories have it, and those that agents read often, as what every task needs is in no message.
 */
export function nearestFirst(memories: ReadonlyArray<MemoryLine>, text: string): ReadonlyArray<MemoryLine> {
  const wanted = stemsOf(Latin.written(text.slice(0, LONGEST)).text);
  const all = memories.map((memory) => ({ memory, stems: stemsOf(Latin.of(`${memory.name} ${memory.description}`)) }));

  const having = new Map<string, number>();
  for (const stem of all.flatMap(({ stems }) => [...stems])) {
    having.set(stem, (having.get(stem) ?? 0) + 1);
  }

  const alike = all.map(({ memory, stems }) => ({
    memory,
    words: [...stems]
      .filter((stem) => wanted.has(stem))
      .reduce((sum, stem) => sum + Math.log(1 + all.length / (having.get(stem) ?? 1)), 0),
  }));
  const most = Math.max(1, ...alike.map(({ words }) => words));

  return alike
    .map(({ memory, words }) => {
      const isWide = memory.scope._tag === "Global" || memory.scope._tag === "Zone";
      return { memory, near: words / most + STEP * (oftenRead(memory.readCount) + (isWide ? 0 : 1)) };
    })
    .toSorted((one, other) => other.near - one.near || inOrder(one.memory, other.memory))
    .map(({ memory }) => memory);
}

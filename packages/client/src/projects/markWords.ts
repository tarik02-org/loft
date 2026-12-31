import type * as Thread from "@loft/domain/Thread";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import { wakeTime } from "@loft/utils/wallClock";

import type { Ending, Mark } from "#/projects/threadList.ts";
import { awaitedWords } from "#/timeline/awaited.ts";

/** What each mark says where it is drawn as a sign. That of `awaits` says more: `awaitsWords`. */
export const MARK_WORDS = {
  needsYou: "Needs you",
  asks: "Has a question",
  running: "Working",
  failed: "Failed",
  hasFailed: "Failed",
  unread: "Has something new",
} as const satisfies Readonly<Record<Exclude<Mark, "awaits">, string>>;

/** What is waited for, and until when. */
export function awaitsWords(awaited: ReadonlyArray<WaitsFor>, now: number): string {
  const [only, ...others] = awaited;
  const at = others.length === 0 ? only?.at : undefined;
  return `Waiting for ${awaitedWords(awaited)}${at === undefined || at <= now ? "" : `, ${wakeTime(at, now)}`}`;
}

const MINUTE = 60_000;
/** As the other times in the list: `40m`, `23h`. */
const howLong = (time: number): string => {
  const minutes = Math.ceil(time / MINUTE);
  return minutes < 60 ? `${minutes}m` : `${Math.round(minutes / 60)}h`;
};
/** What becomes of a project whose work is done: `#12 merged · settles in 40m`. */
export const endingWords = (ending: Ending, now: number): string => `${ending.because} · ${nextWords(ending, now)}`;
/** The same without what its work has come to. */
export const nextWords = (ending: Ending, now: number): string =>
  ending._tag === "Held" ? ending.why : ending.at <= now ? "settles soon" : `settles in ${howLong(ending.at - now)}`;

const ENDS = { idle: "done", failed: "failed", running: "working" } as const satisfies Record<
  Thread.ThreadState,
  string
>;
/** How a subagent has ended. */
export const subagentWords = (state: Thread.ThreadState): string => `Subagent, ${ENDS[state]}`;

export const LISTENING_WORDS = {
  hears: "Waiting for events",
  cannot: "Waiting for events, but can't receive any now",
} as const;

type Tone = "warning" | "bad" | "good" | "quiet";
const STATES: Readonly<Record<Mark, readonly [Tone, string]>> = {
  needsYou: ["warning", "Needs you"],
  failed: ["bad", "Failed"],
  hasFailed: ["bad", "Failed"],
  unread: ["good", "Something new"],
  asks: ["quiet", "Has a question"],
  running: ["quiet", "Working"],
  awaits: ["quiet", "Waiting"],
};
/** The same where a mark is in words. */
export function stateOf(mark: Mark, awaited: ReadonlyArray<WaitsFor>): { readonly tone: Tone; readonly says: string } {
  const [tone, says] = STATES[mark];
  return { tone, says: mark === "awaits" ? `${says} for ${awaitedWords(awaited)}` : says };
}

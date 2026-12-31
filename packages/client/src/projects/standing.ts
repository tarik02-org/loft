import type { WaitsFor } from "@loft/domain/WaitsFor";

import { awaitsWords, LISTENING_WORDS } from "#/projects/markWords.ts";
import type { Mark } from "#/projects/threadList.ts";

// What a list says of a thread: one of four states, each with a sign. All else is told where one looks closer.

export type State = "needsYou" | "finished" | "working" | "waiting";
/** The most pressing one first. */
const STATES = ["needsYou", "finished", "working", "waiting"] as const satisfies ReadonlyArray<State>;

interface Known {
  readonly mark?: Mark | undefined;
  readonly awaited?: ReadonlyArray<WaitsFor>;
  /** Whether events may wake it, and all of them can be heard of now. */
  readonly listening?: "hears" | "cannot" | undefined;
  /** Whether something wakes it again and again. */
  readonly repeats?: boolean;
  /** Whether it has come back from being snoozed. */
  readonly isBack?: boolean;
}
/** How something stands, with what says so. */
export interface Stand extends Known {
  readonly state: State;
}

const BY_MARK: Readonly<Record<Mark, State | undefined>> = {
  needsYou: "needsYou",
  failed: "needsYou",
  // Somebody has seen it.
  hasFailed: undefined,
  unread: "finished",
  running: "working",
  awaits: "waiting",
  // Its agent has gone on without an answer.
  asks: undefined,
};

/** Nothing where all of it rests and was looked at. */
export function standOf(known: Known): Stand | undefined {
  const { mark, listening, repeats = false, isBack = false } = known;
  const byMark = mark === undefined ? undefined : BY_MARK[mark];
  const state =
    listening === "cannot"
      ? "needsYou"
      : isBack && byMark !== "needsYou"
        ? "finished"
        : (byMark ?? (listening === "hears" || repeats ? "waiting" : undefined));
  return state === undefined ? undefined : { ...known, state };
}

/** The most pressing of these. */
export const firstToSay = (stands: ReadonlyArray<Stand | undefined>): Stand | undefined =>
  STATES.map((state) => stands.find((stand) => stand?.state === state)).find((stand) => stand !== undefined);

/** Whether a person would want to look there now. */
export const isPressing = (stand: Stand | undefined): boolean =>
  stand?.state === "needsYou" || stand?.state === "finished";

/** What the sign says to whoever points at it. */
export function standWords({ state, mark, awaited = [], listening, isBack = false }: Stand, now: number): string {
  switch (state) {
    case "needsYou":
      return mark === "failed"
        ? "Needs you: the last turn failed"
        : mark === "needsYou"
          ? "Needs you"
          : `Needs you: ${LISTENING_WORDS.cannot.toLowerCase()}`;
    case "finished":
      return isBack ? "Back from snooze" : "Finished";
    case "working":
      return "Working";
    case "waiting":
      return awaited.length > 0
        ? awaitsWords(awaited, now)
        : listening === undefined
          ? "Something is planned"
          : LISTENING_WORDS.hears;
  }
}

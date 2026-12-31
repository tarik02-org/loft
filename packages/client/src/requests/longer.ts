import { thingsInSentence } from "@loft/domain/accessWords";
import type { ByHand, Lasting, Longer } from "@loft/domain/ByHand";
import type { Project, ProjectId } from "@loft/domain/Project";
import type { Thread, ThreadId } from "@loft/domain/Thread";
import type { Zone } from "@loft/domain/Zone";
import * as Plural from "@loft/utils/Plural";
import * as Duration from "effect/Duration";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { calledServer } from "#/connection/serverTitles.ts";

// The sentence of what a person says for longer, where Loft asks them: what, where and for how long.

const LASTING = {
  turn: "for this turn",
  today: "until tonight",
  hour: "for an hour",
  day: "for a day",
  week: "for a week",
  good: "for good",
} as const;
export const HowLong = Schema.Literals(["turn", "today", "hour", "day", "week", "good"]);
export type HowLong = typeof HowLong.Type;
export const HOW_LONG: ReadonlyArray<readonly [HowLong, string]> = HowLong.literals.map((id) => [id, LASTING[id]]);

const tonight = (now: number): number => new Date(now).setHours(24, 0, 0, 0);
export function lastingFrom(howLong: HowLong, now: number): Lasting {
  switch (howLong) {
    case "turn":
      return { _tag: "Turn" };
    case "good":
      return { _tag: "Good" };
    case "today":
      return { _tag: "Until", as: howLong, endsAt: tonight(now) };
    case "hour":
    case "day":
    case "week":
      return { _tag: "Until", as: howLong, endsAt: now + Duration.toMillis(`1 ${howLong}`) };
  }
}

/** Somewhere that something can be said for, as a thread that asks lies. */
export interface PlaceInSentence {
  readonly id: string;
  readonly words: string;
  readonly place: Longer["place"];
}
/** The nearest first. `projects` has all that the thread is in, from the top. */
export const placesAround = (
  projects: ReadonlyArray<Pick<Project, "id" | "name">>,
  zone: Pick<Zone, "name"> | undefined,
): ReadonlyArray<PlaceInSentence> => [
  { id: "thread", words: "in this thread", place: { _tag: "Thread" } },
  ...projects
    .toReversed()
    .map(({ id, name }) => ({ id, words: `in ${name}`, place: { _tag: "Project", projectId: id } as const })),
  ...(zone === undefined ? [] : [{ id: "zone", words: `in all of ${zone.name}`, place: { _tag: "Zone" } as const }]),
  { id: "everywhere", words: "everywhere", place: { _tag: "Everywhere" } },
];

const placeInWords = (place: Longer["place"], projectNamed: (id: ProjectId) => string | undefined): string => {
  switch (place._tag) {
    case "Thread":
      return "in this thread";
    case "Project":
      return `in ${projectNamed(place.projectId) ?? "a project"}`;
    case "Zone":
      return "in the whole zone";
    case "Everywhere":
      return "everywhere";
  }
};

/** Where and for how long: `in Harbour until tonight`. */
export const lastingInWords = (
  { place, lasting }: Pick<Longer, "place" | "lasting">,
  projectNamed: (id: ProjectId) => string | undefined,
): string => {
  const howLong = lasting._tag === "Until" ? lasting.as : lasting._tag === "Turn" ? "turn" : "good";
  // A turn is somewhere already.
  return [...(howLong === "turn" ? [] : [placeInWords(place, projectNamed)]), LASTING[howLong]].join(" ");
};
/** With what it is about: `create_issue in Harbour until tonight`. */
export const longerInWords = (longer: Longer, projectNamed: (id: ProjectId) => string | undefined): string =>
  `${thingsInSentence(longer.things, calledServer)} ${lastingInWords(longer, projectNamed)}`;

/** What of it still holds, which can be taken back. */
export const holdingOf = (
  all: ReadonlyArray<ByHand>,
  { things, place }: Longer,
  { word, threadId, now }: { readonly word: ByHand["word"]; readonly threadId: ThreadId; readonly now: number },
): ReadonlyArray<ByHand> => {
  const isThere = (at: ByHand["place"]) =>
    at._tag === "Thread"
      ? place._tag === "Thread" && at.threadId === threadId
      : at._tag === "Project"
        ? place._tag === "Project" && at.projectId === place.projectId
        : at._tag === place._tag;
  return all.filter(
    (one) =>
      one.word === word &&
      (one.endsAt === null || one.endsAt > now) &&
      isThere(one.place) &&
      things.some((thing) => Equal.equals(thing, one.thing)),
  );
};

/** Whether somebody has taken it back, or said something else since: by its own words it would hold. */
export const isTakenBack = (
  all: ReadonlyArray<ByHand>,
  longer: Longer,
  at: { readonly word: ByHand["word"]; readonly threadId: ThreadId; readonly now: number },
): boolean => {
  const { lasting } = longer;
  const isOver = lasting._tag === "Turn" || (lasting._tag === "Until" && lasting.endsAt <= at.now);
  return !isOver && holdingOf(all, longer, at).length === 0;
};

/** The thread that a work was begun in. What is said for one of its threads is kept with that. */
export function begunIn(threads: ReadonlyArray<Pick<Thread, "id" | "parent">>, id: ThreadId): ThreadId {
  const parent = threads.find((one) => one.id === id)?.parent?.threadId;
  return parent === undefined ? id : begunIn(threads, parent);
}

const UNITS = [
  { unit: "day", millis: 86_400_000 },
  { unit: "hour", millis: 3_600_000 },
  { unit: "minute", millis: 60_000 },
] as const;
/** How long something still holds: `for good`, `until tonight`, `for 40 minutes more`. */
export function endInWords(endsAt: ByHand["endsAt"], now: number): string {
  if (endsAt === null) {
    return LASTING.good;
  }
  if (endsAt === tonight(now)) {
    return LASTING.today;
  }
  const left = Math.max(0, endsAt - now);
  const { unit, millis } = UNITS.find((one) => left >= one.millis) ?? UNITS[2];
  return `for ${Plural.count(Math.max(1, Math.round(left / millis)), unit)} more`;
}

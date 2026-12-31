import * as Duration from "effect/Duration";
import { byId, lineTo } from "@loft/domain/projectTree";
import type * as Project from "@loft/domain/Project";
import { addSpent, NOTHING_SPENT } from "@loft/domain/Usage";
import type { Spent } from "@loft/domain/Usage";

import type { DaySpent } from "../SpentRpcs.ts";

export interface Part {
  /** What tells it from others, which may be called the same. */
  readonly key: string;
  readonly name: string;
  readonly spent: Spent;
}

/** What was spent on each thing, the dearest first, and those without a known price by their tokens. */
export function partsBy<Key extends string>(
  days: ReadonlyArray<DaySpent>,
  keyOf: (day: DaySpent) => Key,
  nameOf: (key: Key) => string = (key) => key,
): ReadonlyArray<Part> {
  const parts = [...Map.groupBy(days, keyOf)].map(([key, those]) => ({
    key,
    name: nameOf(key),
    spent: those.reduce((sum: Spent, day) => addSpent(sum, day), NOTHING_SPENT),
  }));
  return parts.toSorted(
    (one, other) => (other.spent.cost ?? -1) - (one.spent.cost ?? -1) || other.spent.unpriced - one.spent.unpriced,
  );
}

/** What was spent in one at the top, with how that was made up. */
export interface TreePart extends Part {
  readonly inside: ReadonlyArray<Part>;
}

/** No ID is one of these. */
const [BY_THEMSELVES, DELETED] = ["by themselves", "deleted"];

/** By the projects at the top, with what was spent in each that is inside. */
export function partsByTree(
  days: ReadonlyArray<DaySpent>,
  projects: ReadonlyArray<Pick<Project.Project, "id" | "parentId" | "name">>,
): ReadonlyArray<TreePart> {
  const known = byId(projects);
  const lineOf = ({ projectId }: DaySpent) => (projectId === null ? [] : lineTo(known, projectId));
  const topOf = (day: DaySpent): string => (day.projectId === null ? BY_THEMSELVES : (lineOf(day)[0]?.id ?? DELETED));
  const names = new Map<string, string>([
    ...projects.map(({ id, name }) => [id, name] as const),
    [BY_THEMSELVES, "Projects by themselves"],
    [DELETED, "Deleted project"],
  ]);
  const inside = Map.groupBy(days, topOf);
  return partsBy(days, topOf, (key) => names.get(key) ?? key).map((part) => {
    const those = inside.get(part.key) ?? [];
    // By the project itself; those that are gone are together, as nobody knows any more which they were.
    const keyOf = (day: DaySpent): string => lineOf(day).at(-1)?.id ?? part.key;
    const paths = new Map(
      those.map((day) => {
        const within = lineOf(day).slice(1);
        return [keyOf(day), within.length === 0 ? "Itself" : within.map(({ name }) => name).join(" / ")];
      }),
    );
    const own = partsBy(those, keyOf, (key) => paths.get(key) ?? key);
    return Object.assign(part, { inside: own.length > 1 ? own : [] });
  });
}

const DAY = Duration.toMillis("1 day");

/** Each of the last days up to `today`, also those on which nothing was spent. */
export function eachDay(days: ReadonlyArray<DaySpent>, today: string, count: number): ReadonlyArray<Part> {
  const spent = new Map(partsBy(days, ({ day }) => day).map((part) => [part.key, part.spent]));
  return Array.from({ length: count }, (_, index) => {
    const name = new Date(Date.parse(today) - (count - 1 - index) * DAY).toISOString().slice(0, 10);
    return { key: name, name, spent: spent.get(name) ?? NOTHING_SPENT };
  });
}

import type { Thread } from "@loft/domain/Thread";
import * as SearchWords from "@loft/utils/SearchWords";

import type { Listed } from "#/commands/offers.ts";
import { keyOfPlace } from "#/search/search.ts";
import type { FoundProject, Result } from "#/search/search.ts";
import type { SettingsFound } from "#/search/settingsSearch.ts";

/** A row of what was found, by which it is chosen, whatever stands above it. */
export type Target<Entry extends SettingsFound> = { readonly key: string } & (
  | { readonly _tag: "Project"; readonly found: FoundProject }
  | { readonly _tag: "Thread"; readonly thread: Thread }
  | { readonly _tag: "Command"; readonly listed: Listed }
  | { readonly _tag: "Setting"; readonly entry: Entry }
  | { readonly _tag: "Said"; readonly result: Result }
);

export const keyOfThread = ({ id }: Pick<Thread, "id">): string => `title ${id}`;
export const keyOfResult = ({ thread, hit }: Result): string =>
  `thread ${thread.id} ${hit === undefined ? "" : keyOfPlace(hit.place)}`;

export interface AllFound<Entry extends SettingsFound> {
  readonly projects: ReadonlyArray<FoundProject>;
  /** Those that are called so. */
  readonly threads: ReadonlyArray<Thread>;
  readonly commands: ReadonlyArray<Listed>;
  readonly settings: ReadonlyArray<Entry>;
  /** What the server has found, which comes later. */
  readonly results: ReadonlyArray<Result>;
}

type Kind = "Project" | "Thread" | "Command" | "Setting";
/** Projects and threads stand under one heading. */
const TOGETHER: ReadonlyArray<ReadonlyArray<Kind>> = [["Project", "Thread"], ["Command"], ["Setting"]];

/**
 * In which order the kinds stand for what is looked for: the one that has the best name first. Where they are as good,
 * one's own projects and threads come before what can be done and set.
 */
export function kindsFor(
  { projects, threads, commands, settings }: Omit<AllFound<SettingsFound>, "results">,
  query: string,
): ReadonlyArray<ReadonlyArray<Kind>> {
  const best = (names: ReadonlyArray<string>) => Math.min(...names.map((name) => SearchWords.rankOf(name, query)));
  const ranks: Readonly<Record<Kind, number>> = {
    Project: best(projects.map(({ project }) => project.name)),
    Thread: best(threads.map(({ title }) => title)),
    Command: best(commands.map(({ command }) => command.title)),
    Setting: best(settings.map(({ title }) => title)),
  };
  const rankOf = (kinds: ReadonlyArray<Kind>) => Math.min(...kinds.map((kind) => ranks[kind]));
  return TOGETHER.map((kinds) => kinds.toSorted((one, other) => ranks[one] - ranks[other])).toSorted(
    (one, other) => rankOf(one) - rankOf(other),
  );
}

/** All rows, in the order in which they stand. What comes later is last, so nothing moves for it. */
export const targetsOf = <Entry extends SettingsFound>(
  { projects, threads, commands, settings, results }: AllFound<Entry>,
  kinds: ReadonlyArray<ReadonlyArray<Kind>> = TOGETHER,
): ReadonlyArray<Target<Entry>> => {
  const rows: Readonly<Record<Kind, ReadonlyArray<Target<Entry>>>> = {
    Project: projects.map((found) => ({ _tag: "Project", key: `project ${found.project.id}`, found })),
    Thread: threads.map((thread) => ({ _tag: "Thread", key: keyOfThread(thread), thread })),
    Command: commands.map((listed) => ({ _tag: "Command", key: `command ${listed.command.id}`, listed })),
    Setting: settings.map((entry) => ({ _tag: "Setting", key: `setting ${entry.id}`, entry })),
  };
  return [
    ...kinds.flat().flatMap((kind) => rows[kind]),
    ...results.map((result): Target<Entry> => ({ _tag: "Said", key: keyOfResult(result), result })),
  ];
};

/** What was said, without threads that are only called so and stand above already. */
export const besideTitles = (
  results: ReadonlyArray<Result>,
  titled: ReadonlyArray<Pick<Thread, "id">>,
): ReadonlyArray<Result> => {
  const above = new Set(titled.map(({ id }) => id));
  return results.filter(({ thread, found }) => found.hits.length > 0 || !above.has(thread.id));
};

/** Where one is without having chosen a row. */
export const firstOf = (targets: ReadonlyArray<Target<SettingsFound>>): number => {
  const [first, second] = targets;
  // The first thing that was said is of more use than the thread it is in, which is above it.
  return first?._tag === "Said" &&
    !first.result.found.isNamed &&
    second?._tag === "Said" &&
    second.result.hit !== undefined
    ? 1
    : 0;
};

import type { KeptFor } from "@loft/domain/ProjectMove";
import type { Zone } from "@loft/domain/Zone";
import * as Elapsed from "@loft/utils/Elapsed";
import * as Plural from "@loft/utils/Plural";
import * as SearchWords from "@loft/utils/SearchWords";

import { keptInWords } from "#/projects/keptInWords.ts";
import { endingWords } from "#/projects/markWords.ts";
import { countIn, membersOf, pathOf } from "#/projects/threadList.ts";
import type { Branch } from "#/projects/threadList.ts";
import { saidIn } from "#/settings/saidIn.ts";

interface Around {
  readonly zones: ReadonlyArray<Pick<Zone, "id" | "name">>;
  /** What is kept for projects, such as memories. */
  readonly kept: ReadonlyArray<KeptFor>;
  readonly now: number;
  /** Whether it stands by itself, and not under what it is inside of. */
  readonly isApart: boolean;
}

/** What the row of a project says below its name. */
export function factsOf(branch: Branch, { zones, kept, now, isApart }: Around): ReadonlyArray<string> {
  const { project, within, updatedAt, settledBecause, ending } = branch;
  const threadCount = countIn(branch);
  return [
    ...(settledBecause === undefined ? [] : [settledBecause]),
    ...(ending === undefined ? [] : [endingWords(ending, now)]),
    ...(isApart && within.length > 0 ? [`In ${pathOf(within)}`] : []),
    ...(zones.length > 1 && project.parentId === null
      ? zones.filter(({ id }) => id === project.zoneId).map(({ name }) => name)
      : []),
    ...(threadCount > 0 ? [Plural.count(threadCount, "thread")] : []),
    ...keptInWords(kept.filter(({ projectId }) => projectId === project.id)),
    Elapsed.since(Math.max(project.touchedAt, updatedAt), now),
  ];
}

/** What the search of the settings finds a project by beside its name: its conversations, and what its settings say. */
export const saidInBranch = (branch: Branch): ReadonlyArray<string> => [
  ...branch.within,
  ...membersOf(branch).map(({ title }) => title),
  ...saidIn(branch.project.settings),
];

/** Those that have all of the words: in their names, in those of what they are inside of, or in their threads. */
export const branchesWith = (all: ReadonlyArray<Branch>, words: ReadonlyArray<string>): ReadonlyArray<Branch> =>
  all.filter((branch) => {
    const text = [branch.project.name, ...branch.within, ...membersOf(branch).map(({ title }) => title)].join("\n");
    return SearchWords.areIn(text, words);
  });

/** Without a name it is called as its first thread again. */
export const nameFrom = (typed: string): string | null => (typed.trim() === "" ? null : typed.trim());

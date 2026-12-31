import type { Project } from "@loft/domain/Project";
import { byId, lineTo } from "@loft/domain/projectTree";
import type { Thread, ThreadId } from "@loft/domain/Thread";
import * as SearchWords from "@loft/utils/SearchWords";

import { useOlderCalled } from "#/finding/olderCalled.ts";
import { projectsFound } from "#/projects/projectChoices.ts";
import type { Where } from "#/projects/projectChoices.ts";
import { pathOf } from "#/projects/threadList.ts";

/** Of each kind. More are found by their names. */
const SHOWN = 20;

interface Row {
  readonly where: Where;
  readonly name: string;
  /** What it is inside of. */
  readonly within: string;
}

/** Threads that most likely are meant stand before all others. */
export interface First {
  readonly heading: string;
  readonly ids: ReadonlySet<ThreadId>;
}

export interface WhereOptions {
  readonly threads: ReadonlyArray<Thread>;
  readonly projects: ReadonlyArray<Project>;
  /** All that there are, to say what one is inside of. */
  readonly all: ReadonlyArray<Project>;
  /** What stands above each kind, in the order of these. */
  readonly headings: ReadonlyArray<readonly [kind: Where["kind"], heading: string]>;
  readonly first?: First | undefined;
}

/** Threads and projects to choose one from, the last ones used first. For `settled` see `useOlderCalled`. */
export function useWhereFound(
  { threads, projects, all, headings, first }: WhereOptions,
  { query, settled, now }: { readonly query: string; readonly settled: string; readonly now: number },
) {
  const words = SearchWords.of(query);
  const names = byId(all);
  const older = useOlderCalled(query, settled, now);
  const oldIds = new Set(older.threads.map(({ id }) => id));
  const rowOf = ({ id, title, projectId }: Thread): Row => ({
    where: { kind: "thread", id },
    name: title,
    // One that was begun by itself has a project that is called as it is.
    within: pathOf(
      lineTo(names, projectId)
        .map((project) => project.name)
        .filter((name, index, line) => index < line.length - 1 || name !== title),
    ),
  });
  const isFirst = (id: ThreadId) => first?.ids.has(id) === true;
  const found = threads
    .filter(({ title }) => SearchWords.areIn(title, words))
    .toSorted((one, other) => other.updatedAt - one.updatedAt);
  const rowsOf = {
    project: (): ReadonlyArray<Row> =>
      projectsFound(all, projects, query).map(({ id, name, within }) => ({
        where: { kind: "project", id },
        name,
        within,
      })),
    thread: (): ReadonlyArray<Row> => found.filter(({ id }) => !oldIds.has(id) && !isFirst(id)).map(rowOf),
  };
  const parts = [
    ...(first === undefined
      ? []
      : [{ kind: "thread" as const, heading: first.heading, rows: found.filter(({ id }) => isFirst(id)).map(rowOf) }]),
    ...headings.map(([kind, heading]) => ({ kind, heading, rows: rowsOf[kind]().slice(0, SHOWN) })),
    {
      kind: "thread" as const,
      heading: "Older threads",
      rows: threads.filter(({ id }) => oldIds.has(id) && !isFirst(id)).map(rowOf),
    },
  ].filter(({ rows }) => rows.length > 0);
  return { parts, isNothing: !older.isAsked && parts.length === 0 };
}

import { ProjectId } from "@loft/domain/Project";
import type { Project } from "@loft/domain/Project";
import type { Request } from "@loft/domain/Request";
import { ThreadId } from "@loft/domain/Thread";
import type { Thread } from "@loft/domain/Thread";
import type { ThreadWaits } from "@loft/domain/WaitsFor";

/** Each immutable list has one index, shared even when several views read older snapshots. */
function index<Row, Index extends object>(build: (rows: ReadonlyArray<Row>) => Index) {
  const known = new WeakMap<ReadonlyArray<Row>, Index>();

  return (rows: ReadonlyArray<Row>): Index => {
    let made = known.get(rows);
    if (made === undefined) {
      made = build(rows);
      known.set(rows, made);
    }
    return made;
  };
}

const byId = <Row extends { readonly id: string }>(rows: ReadonlyArray<Row>): ReadonlyMap<Row["id"], Row> => {
  const all = new Map<Row["id"], Row>();
  for (const row of rows) {
    all.set(row.id, row);
  }
  return all;
};

function grouped<Row extends object, Key>(key: (row: Row) => Key) {
  // Anchor each group to its first member without keeping departed members alive.
  const startingWith = new WeakMap<Row, WeakRef<ReadonlyArray<Row>>>();

  return index((rows: ReadonlyArray<Row>): ReadonlyMap<Key, ReadonlyArray<Row>> => {
    const groups: Map<Key, ReadonlyArray<Row>> = Map.groupBy(rows, key);
    for (const [id, group] of groups) {
      const first = group[0];
      if (first === undefined) {
        continue;
      }
      const before = startingWith.get(first)?.deref();
      if (before?.length === group.length && group.every((row, i) => row === before[i])) {
        groups.set(id, before);
      } else {
        startingWith.set(first, new WeakRef(group));
      }
    }
    return groups;
  });
}

const byProject = grouped((thread: Thread) => thread.projectId);
const byParentThread = grouped((thread: Thread) => thread.parent?.threadId ?? null);
const byParentProject = grouped((project: Project) => project.parentId);
const byThread = grouped((request: Request) => request.threadId);

export const threadIndex = index((threads: ReadonlyArray<Thread>) => ({
  byId: byId(threads),
  get byProject() {
    return byProject(threads);
  },
  get byParent() {
    return byParentThread(threads);
  },
}));

export const projectIndex = index((projects: ReadonlyArray<Project>) => ({
  byId: byId(projects),
  get byParent() {
    return byParentProject(projects);
  },
}));

export const requestIndex = index((requests: ReadonlyArray<Request>) => ({
  byId: byId(requests),
  get byThread() {
    return byThread(requests);
  },
}));

export const waitsByThread = index(
  (rows: ReadonlyArray<ThreadWaits>): ReadonlyMap<ThreadId, ThreadWaits["waits"]> =>
    new Map(rows.map(({ threadId, waits }) => [threadId, waits])),
);

export const projectIn = (projects: ReadonlyArray<Project>, id: string | null | undefined) =>
  id === null || id === undefined ? undefined : projectIndex(projects).byId.get(ProjectId.make(id));

export const threadInList = (threads: ReadonlyArray<Thread>, id: string | null | undefined) =>
  id === null || id === undefined ? undefined : threadIndex(threads).byId.get(ThreadId.make(id));

export const titlesOf = (threads: ReadonlyArray<Thread>, ids: ReadonlyArray<string | null>) =>
  ids.map((id) => threadInList(threads, id)?.title);

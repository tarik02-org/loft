import { answered } from "@loft/utils/answering";
import type { ChangedRows } from "@loft/domain/Change";
import type * as Project from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import { ask } from "@loft/plugin/host/ask";
import type { QueryClient } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { queryClient } from "#/connection/client.ts";
import { KEYS } from "#/connection/keys.ts";
import type { Key } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";

// The lists of threads and projects are long, and with each message one row of them changes. So single rows are read and
// put into the list that is there.

interface RowsOptions<Row extends { readonly id: string }> {
  readonly cache: QueryClient;
  /** Of the whole list. */
  readonly queryKey: Key;
  /** Answers without those that are gone. */
  readonly some: (ids: ReadonlyArray<Row["id"]>) => Promise<ReadonlyArray<Row>>;
  /** In which order they are. Without it, new ones come last. */
  readonly order?: (one: Row, other: Row) => number;
}

/** The list with these rows as they are now, and new ones at its end. */
const withRows = <Row extends { readonly id: string }>(
  list: ReadonlyArray<Row>,
  asked: ReadonlySet<string>,
  rows: ReadonlyArray<Row>,
): ReadonlyArray<Row> => {
  const now = new Map(rows.map((row) => [row.id, row]));
  const before = new Set(list.map(({ id }) => id));
  return [
    ...list.flatMap((row) => (asked.has(row.id) ? (now.get(row.id) ?? []) : [row])),
    ...rows.filter(({ id }) => !before.has(id)),
  ];
};

export const makeRows = <Row extends { readonly id: string }>({ cache, queryKey, some, order }: RowsOptions<Row>) => {
  const ordered = (rows: ReadonlyArray<Row>) => (order === undefined ? rows : rows.toSorted(order));
  const list = () => cache.getQueryCache().find<ReadonlyArray<Row>>({ queryKey, exact: true });
  const isOnItsWay = () => (list()?.state.fetchStatus ?? "idle") !== "idle";
  /** Once nothing of the list is on its way. What was may have been given up for another that is. */
  const arrived: Effect.Effect<void> = Effect.suspend(() =>
    isOnItsWay()
      ? // BOUNDARY: React Query keeps the error; here we only wait for the list to stop changing.
        Effect.andThen(Effect.ignore(Effect.tryPromise(() => Promise.resolve(list()?.promise))), arrived)
      : Effect.void,
  );
  /** Nobody has it, or it is read as a whole once somebody looks: rows put into it would make it look right. */
  const isToBeRead = () => {
    const state = list()?.state;
    return state?.data === undefined || state.isInvalidated;
  };

  const readNow = (ids: ReadonlySet<Row["id"]>): Effect.Effect<void> =>
    Effect.gen(function* () {
      // What the server says of the list may be from before the change, and would undo the rows.
      yield* arrived;
      if (isToBeRead()) {
        return;
      }
      const before = list()?.state.dataUpdateCount;
      // BOUNDARY: If the changed rows cannot be read, invalidate the whole list instead.
      const rows = yield* Effect.option(Effect.tryPromise(() => some([...ids])));
      if (Option.isNone(rows)) {
        yield* Effect.promise(() => cache.invalidateQueries({ queryKey, exact: true }));
        return;
      }
      if (isOnItsWay() || list()?.state.dataUpdateCount !== before) {
        // Nobody knows which of the two answers is newer.
        yield* readNow(ids);
        return;
      }
      if (!isToBeRead()) {
        cache.setQueryData<ReadonlyArray<Row>>(queryKey, (all) => all && ordered(withRows(all, ids, rows.value)));
      }
    });

  /** One after another, or an older answer could come last. What is wanted meanwhile is asked together. */
  let last = Promise.resolve();
  let next: { readonly ids: Set<Row["id"]>; readonly done: Promise<void> } | undefined;
  /** Ends once they are as they are now. */
  const read = (ids: ReadonlyArray<Row["id"]>): Promise<void> => {
    if (next === undefined) {
      const wanted = new Set<Row["id"]>();
      const done = last.then(() => {
        next = undefined;
        return answered(readNow(wanted));
      });
      next = { ids: wanted, done };
      last = done;
    }
    ids.forEach((id) => {
      next?.ids.add(id);
    });
    return next.done;
  };

  const retained = new Set<string>();
  const retain = (ids: ReadonlyArray<string>): void => {
    for (const id of ids) {
      retained.add(id);
    }
  };

  /** Having been listed once is no reason to keep asking for a row outside the current window. */
  const readList = (all: () => Promise<ReadonlyArray<Row>>): Promise<ReadonlyArray<Row>> =>
    all().then((listed) => {
      const checked = new Set(listed.map(({ id }) => id));
      const known = cache.getQueryData<ReadonlyArray<Row>>(queryKey) ?? [];
      const addOthers = (rows: ReadonlyArray<Row>): Promise<ReadonlyArray<Row>> => {
        const others = known.filter(({ id }) => retained.has(id) && !checked.has(id)).map(({ id }) => id);
        if (others.length === 0) {
          return Promise.resolve(rows);
        }
        const before = retained.size;
        return some(others).then((found) => {
          const now = ordered([...rows, ...found]);
          // Somebody may have opened another old thread while these were on their way.
          if (before === retained.size) {
            return now;
          }
          for (const id of others) {
            checked.add(id);
          }
          return addOthers(now);
        });
      };
      return addOthers(listed);
    });
  return { read, readList, retain };
};

const threads = makeRows<Thread.Thread>({
  cache: queryClient,
  queryKey: KEYS.threads,
  some: (threadIds) => ask(loft["threads.some"]({ threadIds })),
  // As the server has it.
  order: (one, other) => one.createdAt - other.createdAt || (one.id < other.id ? -1 : 1),
});
/** Those asked for on this page or kept on this device for reading offline. */
export const retainThreads = threads.retain;
/** All threads that are at hand, and those that were read beside them. */
export const readThreads = threads.readList;
const projects = makeRows<Project.Project>({
  cache: queryClient,
  queryKey: KEYS.projects,
  some: (projectIds) => ask(loft["projects.some"]({ projectIds })),
});

export const threadRow = (id: Thread.ThreadId): ChangedRows => ({ topic: "threads", ids: [id] });
export const projectRow = (id: Project.ProjectId): ChangedRows => ({ topic: "projects", ids: [id] });

/** Reads these rows again, and with projects what is asked about them. */
export const readRows = (rows: ChangedRows): Promise<unknown> =>
  rows.topic === "threads"
    ? threads.read(rows.ids)
    : Promise.all([
        projects.read(rows.ids),
        // What one is offered is learned from those beside it, so this is not of these projects alone.
        queryClient.invalidateQueries({ queryKey: KEYS.projects, predicate: ({ queryKey }) => queryKey.length > 1 }),
      ]);

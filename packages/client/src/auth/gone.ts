import { ThreadId } from "@loft/domain/Thread";
import { ask } from "@loft/plugin/host/ask";
import { hashKey } from "@tanstack/react-query";
import type { QueryKey } from "@tanstack/react-query";
import * as Effect from "effect/Effect";

import { queryClient } from "#/connection/client.ts";
import { keepLast } from "#/connection/lastRead.ts";
import { loft } from "#/connection/rpc.ts";
import { dropAsked, dropFolders, keptAsked } from "#/queries/lastLists.ts";
import { queries } from "#/queries/lists.ts";
import { dropLayouts } from "#/queries/projects.ts";
import { retainThreads } from "#/queries/rows.ts";
import { dropThread, keptThreads } from "#/thread/keptThread.ts";
import { dropViews } from "#/views/ownedViews.ts";

/** Offline conversations still need their rows after the next full list. */
export const retainKeptThreads = Effect.map(keptThreads, retainThreads);

const idsOf = (all: ReadonlyArray<{ readonly id: string }>): ReadonlySet<string> => new Set(all.map(({ id }) => id));

const isOf = (queryKey: QueryKey, list: { readonly queryKey: QueryKey }) =>
  hashKey(queryKey) === hashKey(list.queryKey);

/**
 * Of threads the server tells those at hand, and none that one opened long ago. So it is asked for each that this device
 * has something of. Without an answer all of it stays.
 */
const dropGoneThreads = Effect.gen(function* () {
  const known = queryClient.getQueryData(queries.threads.queryKey);
  if (known === undefined) {
    return;
  }
  const listed = idsOf(known);
  const kept = new Set((yield* Effect.all([keptThreads, keptAsked])).flat());
  const unsure = [...kept].filter((id) => !listed.has(id)).map((id) => ThreadId.make(id));
  if (unsure.length === 0) {
    return;
  }
  const there = idsOf(yield* Effect.tryPromise(() => ask(loft["threads.some"]({ threadIds: unsure }))));
  yield* Effect.forEach(
    unsure.filter((id) => !there.has(id)),
    (id) => Effect.andThen(dropThread(id), dropAsked(id)),
    { discard: true },
  );
}).pipe(Effect.ignore);

/** Has this device keep nothing of threads and projects that are gone, as often as the server tells its lists. */
export const followGone = (): void => {
  queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.action.type !== "success" || event.action.manual === true) {
      return;
    }
    const { queryKey } = event.query;
    if (isOf(queryKey, queries.threads)) {
      keepLast("gone/threads", () => dropGoneThreads);
    } else if (isOf(queryKey, queries.projects)) {
      keepLast("gone/projects", () => {
        const left = queryClient.getQueryData(queries.projects.queryKey);
        return left === undefined
          ? Effect.void
          : Effect.all([dropLayouts(idsOf(left)), dropViews(idsOf(left)), dropFolders(idsOf(left))], { discard: true });
      });
    }
  });
};

import { ThreadId } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";
import type { ProjectId } from "@loft/domain/Project";
import { ask } from "@loft/plugin/host/ask";
import { answerOf } from "@loft/utils/answering";
import type { Reason } from "@loft/utils/Reason";
import { useQuery } from "@tanstack/react-query";
import * as Effect from "effect/Effect";

import { queryClient } from "#/connection/client.ts";
import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { toldBy } from "#/queries/followChanges.ts";
import { threadIndex, threadInList, titlesOf } from "#/projects/indexes.ts";
import { queries, useOfThreads, useThreadAtHand } from "#/queries/lists.ts";
import { readRows, retainThreads } from "#/queries/rows.ts";

// The list has the threads at hand: `threads.list`. Whoever holds the ID of another one, as from a link, an automation or
// a notification, has it brought into the list, where it stays.

const BETWEEN = " ";

/** Has these be in the list from now on. Those that are there already are told of by the server as they change. */
export const bringThreads = (ids: ReadonlyArray<ThreadId>) => {
  retainThreads(ids);
  const threads = queryClient.getQueryData(queries.threads.queryKey);
  const there = threads === undefined ? undefined : threadIndex(threads).byId;
  const missing = ids.filter((id) => !there?.has(id));
  return missing.length === 0 ? Promise.resolve(null) : readRows({ topic: "threads", ids: missing }).then(() => null);
};

/**
 * Has these be in the list, as far as they are there. Answers whether one of them is still asked for: until then nobody
 * knows that it is gone.
 */
export function useBringThreads(ids: ReadonlyArray<string | null | undefined>): boolean {
  // One text, so that nobody is drawn anew as other threads change.
  const missing = useOfThreads((threads) => {
    if (ids.length === 0) {
      return "";
    }
    const wanted = ids.filter(
      (id) => id !== undefined && id !== null && id !== "" && threadInList(threads, id) === undefined,
    );
    return [...new Set(wanted)].join(BETWEEN);
  });
  return useQuery({
    ...toldBy([...KEYS.threads, "brought", missing]),
    queryFn: () => bringThreads(missing.split(BETWEEN).map((id) => ThreadId.make(id))),
    enabled: missing !== "",
    // Without a connection nothing is on its way.
  }).isLoading;
}

const atHand = (id: ThreadId) => threadInList(queryClient.getQueryData(queries.threads.queryKey) ?? [], id);

/** One of them for who does something with it now, wherever it is; nothing for one that is gone. */
export const threadNow = (id: ThreadId): Effect.Effect<Thread.Thread | undefined, Reason> =>
  Effect.suspend(() => {
    const known = atHand(id);
    // At once, for what has to go on within a press.
    return known === undefined
      ? Effect.map(
          answerOf(() => bringThreads([id])),
          () => atHand(id),
        )
      : Effect.succeed(known);
  });

/** One of them, wherever it is. */
export function useThread(id: string | null | undefined): {
  readonly thread: Thread.Thread | undefined;
  readonly isAsked: boolean;
} {
  const isAsked = useBringThreads([id]);
  const thread = useThreadAtHand(id);
  return { thread, isAsked: thread === undefined && isAsked };
}

/** What it is called, by an ID that may be of none. */
export const useTitleOf = (id: string | undefined): string | undefined => {
  useBringThreads([id]);
  return useOfThreads((threads) => threadInList(threads, id)?.title);
};

/** The same of several, in their order. */
export const useTitlesOf = (ids: ReadonlyArray<string | null>): ReadonlyArray<string | undefined> => {
  useBringThreads(ids);
  return useOfThreads((threads) => titlesOf(threads, ids));
};

/** Those that were opened since the app began. */
const opened = new Set<string>();
/** Whether one that was opened is there no more. Of others that are not in the list nobody knows. */
export const isGoneNow = (id: string): boolean => {
  const threads = queryClient.getQueryData(queries.threads.queryKey);
  return opened.has(id) && threads !== undefined && threadInList(threads, id) === undefined;
};

/** Has those be in the list that a thread is from, and all that came of it: once somebody opens it. */
export const useBringAround = (threadId: ThreadId): void => {
  useQuery({
    // Whatever it begins from then on is at hand.
    ...toldBy([...KEYS.threads, "around", threadId]),
    queryFn: () => {
      opened.add(threadId);
      retainThreads([threadId]);
      return ask(loft["threads.around"]({ threadId })).then(bringThreads);
    },
  });
};

/** Has all threads of a project but subagents be in the list. */
export const bringOf = (projectId: ProjectId) => ask(loft["threads.ofProject"]({ projectId })).then(bringThreads);

/** The same, once somebody looks at what it has. Answers whether they are on their way. */
export const useBringOfProject = (projectId: ProjectId): boolean =>
  useQuery({
    ...toldBy([...KEYS.threads, "of project", projectId]),
    queryFn: () => bringOf(projectId),
  }).isLoading;

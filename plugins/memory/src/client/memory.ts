import type { NewPlace } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { clientOf } from "@loft/plugin/client/OtherHalf";
import { asking } from "@loft/plugin/client/ask";
import { usePluginChange } from "@loft/plugin/client/change";
import { makePluginContext } from "@loft/plugin/client/shared";
import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

import type { DreamPlan, DreamWork } from "../Dream.ts";
import { MEMORY } from "../Memory.ts";
import type { ApplyMemories, MemoryBatchId, MemoryId, MemoryLine, RememberedFrom } from "../Memory.ts";
import { MemoryRpcs, SENT_AGAIN } from "../MemoryRpcs.ts";
import { TOPICS } from "../topics.ts";

/** Asks the server's half. */
export const makeMemory = Effect.fn("makeMemory")(function* () {
  const client = yield* clientOf(MemoryRpcs, SENT_AGAIN);

  return { client };
});

/** What the plugin knows here, for whatever draws it. */
export class Client extends Context.Service<Client, Effect.Success<ReturnType<typeof makeMemory>>>()("memory/Client") {}
export const { within, useShared } = makePluginContext<Effect.Success<ReturnType<typeof makeMemory>>>();
const useClient = () => useShared().client;

const ALL = [MEMORY, TOPICS.memories] as const;
/** The server tells when these are to be read again. */
const toldBy = (...of: ReadonlyArray<string>) => ({
  queryKey: [...ALL, ...of],
  staleTime: Infinity,
});

/** Those with all the words, the pinned ones first. What there was stays until the answer is here. */
export function useMemories(words: string) {
  const client = useClient();
  return useQuery({
    ...toldBy("list", words),
    queryFn: asking(() => client.list({ words })),
    placeholderData: keepPreviousData,
  });
}

const NO_MEMORIES: ReadonlyArray<MemoryLine> = [];
/** Those that have one of these links in them. */
export function useMemoriesWith(links: ReadonlyArray<string>): ReadonlyArray<MemoryLine> {
  const client = useClient();
  const found = useQueries({
    queries: links.map((words) => ({ ...toldBy("list", words), queryFn: asking(() => client.list({ words })) })),
  });
  return [...new Map(found.flatMap(({ data = NO_MEMORIES }) => data.map((line) => [line.id, line]))).values()];
}

export function useMemory(memoryId: MemoryId) {
  const client = useClient();
  return useQuery({ ...toldBy("one", memoryId), queryFn: asking(() => client.get({ memoryId })) });
}

export function useApplyMemories() {
  const client = useClient();
  return usePluginChange(ALL, (batch: ApplyMemories) => client.apply(batch));
}

export function usePinMemory() {
  const client = useClient();
  return usePluginChange(ALL, (pin: { readonly memoryId: MemoryId; readonly isPinned: boolean }) => client.pin(pin));
}

const NOTHING_REMEMBERED: ReadonlyArray<RememberedFrom> = [];
/** What was remembered from messages of a thread. */
export function useRemembered(threadId: ThreadId) {
  const client = useClient();
  return (
    useQuery({ ...toldBy("thread", threadId), queryFn: asking(() => client.ofThread({ threadId })) }).data ??
    NOTHING_REMEMBERED
  );
}

export function useMemoryHistory() {
  const client = useClient();
  return useQuery({ ...toldBy("history"), queryFn: asking(() => client.history()) });
}

export function useMemoryBatch(batchId: MemoryBatchId) {
  const client = useClient();
  return useQuery({ ...toldBy("batch", batchId), queryFn: asking(() => client.batch({ batchId })) });
}

export function useUndoMemories() {
  const client = useClient();
  return usePluginChange(ALL, (batchId: MemoryBatchId) => client.undo({ batchId }));
}

const DREAMS = [MEMORY, TOPICS.dreams] as const;
/** How Dream does in all places. */
export function useDreams() {
  const client = useClient();
  return useQuery({ queryKey: [...DREAMS, "state"], staleTime: Infinity, queryFn: asking(() => client.dreams()) });
}

/** In how many places it would begin now, for who is about to begin it. */
export function useDreamable() {
  const client = useClient();
  return useQuery({ queryKey: [...DREAMS, "places"], gcTime: 0, queryFn: asking(() => client.dreamable()) });
}

export function useDreamEverywhere() {
  const client = useClient();
  return usePluginChange(DREAMS, (work: DreamWork | null) => client.dreamEverywhere({ work }));
}

export function useDreamAt() {
  const client = useClient();
  return usePluginChange(DREAMS, (begun: { readonly place: NewPlace; readonly work: DreamWork | null }) =>
    client.dreamAt(begun),
  );
}

export function usePlanDreams() {
  const client = useClient();
  return usePluginChange(DREAMS, (plan: DreamPlan | null) => client.planDreams({ plan }));
}

const NO_REPOSITORIES: ReadonlyArray<never> = [];
/** Those that threads have worked in. */
export function useKnownRepositories() {
  const client = useClient();
  return (
    useQuery({
      queryKey: [MEMORY, "repositories"],
      queryFn: asking(() => client.repositories()),
      // Nothing tells of them, and they matter only while somebody chooses one.
      gcTime: 0,
    }).data ?? NO_REPOSITORIES
  );
}

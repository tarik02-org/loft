import type * as Thread from "@loft/domain/Thread";
import type { ContextPart, Piece } from "@loft/domain/ThreadContext";
import { ask } from "@loft/plugin/host/ask";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { keptFor } from "#/queries/keptFor.ts";

/** What the agent was given, read again with each item that the thread gets. */
export const useThreadContext = (threadId: Thread.ThreadId, last: number | undefined) =>
  useQuery({
    queryKey: [...KEYS.threadContext, threadId, last],
    queryFn: () => ask(loft["context.thread"]({ threadId })),
    enabled: last !== undefined,
    placeholderData: keepPreviousData,
    gcTime: 0,
  });

/** Its text, as it was told then. What was told before is shown until the new one is here. */
export const useContextPart = (threadId: Thread.ThreadId, { place, id, toldAt }: ContextPart) =>
  useQuery({
    queryKey: [...KEYS.contextPart, threadId, place, id, toldAt],
    queryFn: () => ask(loft["context.part"]({ threadId, place, id })),
    placeholderData: keptFor(threadId, place, id),
    staleTime: Infinity,
  });

/** What the agent has of one thing that was said. Items never change, and neither does this. */
export const usePieceText = (threadId: Thread.ThreadId, { position, kind, index }: Piece) =>
  useQuery({
    queryKey: [...KEYS.contextPiece, threadId, position, kind, index],
    queryFn: () => ask(loft["context.piece"]({ threadId, position, kind, index })),
    staleTime: Infinity,
  });

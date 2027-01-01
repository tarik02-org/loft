import type * as Settings from "@loft/domain/Settings";
import type * as Thread from "@loft/domain/Thread";
import type { ContextPart, Piece } from "@loft/domain/ThreadContext";
import { ask } from "@loft/plugin/host/ask";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { keptFor } from "#/queries/keptFor.ts";

/** Effective instruction chain key without display names, so renames alone do not refetch. */
export const instructionsKey = (instructions: ReadonlyArray<Settings.Said<string>>): string =>
  JSON.stringify(instructions.map(({ source: { kind, id }, value }) => [kind, id, value]));

/** What the agent was given, read again with each item that the thread gets or when effective instructions change. */
export const useThreadContext = (threadId: Thread.ThreadId, last: number | undefined, instructions?: string) =>
  useQuery({
    queryKey: [...KEYS.threadContext, threadId, last, instructions],
    queryFn: () => ask(loft["context.thread"]({ threadId })),
    enabled: last !== undefined,
    placeholderData: keepPreviousData,
    gcTime: 0,
  });

/** Updated custom instructions waiting for a thread's next turn, or `null` when up to date. */
export const usePendingInstructions = (threadId: Thread.ThreadId, by: ReadonlyArray<string | number> | undefined) =>
  useQuery({
    queryKey: [...KEYS.pendingInstructions, threadId, by],
    queryFn: () => ask(loft["context.pendingInstructions"]({ threadId })),
    enabled: by !== undefined,
    placeholderData: keptFor(threadId),
    gcTime: 0,
  }).data;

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

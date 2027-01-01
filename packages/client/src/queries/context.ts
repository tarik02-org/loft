import type * as Thread from "@loft/domain/Thread";
import type { ContextPart, ContextRevision, Piece } from "@loft/domain/ThreadContext";
import { ask } from "@loft/plugin/host/ask";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { keptFor } from "#/queries/keptFor.ts";

/** Ordinary assistant and tool output doesn't change which instructions the engine has. */
export function instructionsRevision(turns: ReadonlyArray<Thread.Turn>): string {
  const turn = turns.at(-1);
  const last = turn?.items.findLast(
    ({ content }) => content._tag === "Instructions" || content._tag === "Compaction" || content._tag === "Handover",
  );
  return `${turn?.first ?? 0}:${last?.position ?? 0}`;
}

/** What the agent was given, read again with each new item or change of branch. */
export const useThreadContext = (threadId: Thread.ThreadId, revision: ContextRevision | undefined) =>
  useQuery({
    queryKey: [...KEYS.threadContext, threadId, revision],
    queryFn: () => ask(loft["context.thread"]({ threadId })),
    enabled: revision !== undefined,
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

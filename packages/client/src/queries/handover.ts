import type { HandoverWay } from "@loft/domain/Handover";
import type * as Thread from "@loft/domain/Thread";
import { ask } from "@loft/plugin/host/ask";
import { useQuery } from "@tanstack/react-query";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { keptFor } from "#/queries/keptFor.ts";

/** What handing the thread over would take, and `null` where nothing is to be handed over. */
export const useHandoverPreview = (threadId: Thread.ThreadId) =>
  useQuery({
    queryKey: [...KEYS.handover, threadId],
    queryFn: () => ask(loft["handover.preview"]({ threadId })),
    placeholderData: keptFor(threadId),
    gcTime: 0,
  }).data;

/** The ways that a conversation can be handed over. */
export const useHandoverWays = () =>
  useQuery({ queryKey: KEYS.handoverWays, queryFn: () => ask(loft["handover.ways"]()) }).data ?? NO_WAYS;

const NO_WAYS: ReadonlyArray<HandoverWay> = [];

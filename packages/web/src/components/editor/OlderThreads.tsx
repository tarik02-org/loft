import { useOlderOffered } from "@loft/client/finding/useOlderOffered";
import type { OlderOffered } from "@loft/client/message/suggestions";
import type { ZoneId } from "@loft/domain/Zone";
import { useNow } from "@loft/ui/useNow";
import { useSettledDown } from "@loft/ui/useSettledDown";
import type { ReactNode } from "react";

interface OlderThreadsProps {
  readonly query: string;
  readonly zoneId: ZoneId;
  readonly children: (older: OlderOffered | undefined) => ReactNode;
}

/** `useOlderOffered` for a list that is there only while it offers something. */
export const OlderThreads = ({ query, zoneId, children }: OlderThreadsProps) =>
  children(useOlderOffered(query, { settled: useSettledDown(query), now: useNow(), zoneId }));

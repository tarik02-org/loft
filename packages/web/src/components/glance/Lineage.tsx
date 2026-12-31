import type * as Thread from "@loft/domain/Thread";
import { carrying } from "@loft/plugin/kit/carried";
import { GlanceRow, GlanceRows } from "@loft/ui/glance";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import * as Elapsed from "@loft/utils/Elapsed";
import { BotIcon, CornerLeftUpIcon, GitForkIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { useRequests, useThreads, useWaits } from "@loft/client/queries/lists";
import { useThreadGlance } from "#/components/glance/GlanceContext.ts";
import { Marker } from "#/components/sidebar/marks.tsx";
import { KINSHIPS, relativeInWords } from "@loft/client/glance/blockWords";
import { isAtWork, lineageOf } from "@loft/client/thread/relatives";
import type { Kinship } from "@loft/client/thread/relatives";

const ICONS: Readonly<Record<Kinship, LucideIcon>> = {
  parent: CornerLeftUpIcon,
  origin: GitForkIcon,
  subagent: BotIcon,
  fork: GitForkIcon,
};
interface LineageProps {
  readonly thread: Thread.Thread;
  /** Whether another block has those that work now. */
  readonly isWithoutRunning: boolean;
}

/** Where a thread is from, and what came of it. */
export function Lineage({ thread, isWithoutRunning }: LineageProps) {
  const threads = useThreads();
  const requests = useRequests();
  const waits = useWaits();
  const { openThread } = useThreadGlance();
  const now = useNow();
  const rows = lineageOf(thread, threads, requests, waits)
    .filter((relative) => !isWithoutRunning || !isAtWork(relative))
    .map((relative) => {
      const { thread: other, kinship, mark, awaited } = relative;
      const Icon = ICONS[kinship];
      const state = relativeInWords(relative);
      const word = kinship === "subagent" ? undefined : KINSHIPS[kinship];
      return (
        <GlanceRow
          key={`${kinship} ${other.id}`}
          icon={mark === undefined ? <Icon aria-hidden /> : <Marker mark={mark} awaited={awaited} />}
          detail={
            <>
              {word}
              {state !== undefined && (
                <span className={cn(state === "Failed" && "text-destructive")}>
                  {word !== undefined && "· "}
                  {state}
                </span>
              )}
              {word === undefined && state === undefined && Elapsed.since(other.updatedAt, now)}
            </>
          }
          onCarry={carrying({ kind: "thread", id: other.id, label: other.title })}
          onClick={() => {
            openThread(other.id);
          }}
        >
          {other.title}
        </GlanceRow>
      );
    });
  return <GlanceRows rows={rows} of="threads" />;
}

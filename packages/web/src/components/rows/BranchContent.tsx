import { useIsUnsure } from "@loft/client/connection/connection";
import { aloneIn, nameOf } from "@loft/client/projects/listed";
import { isFailedWorking, standWords, whileUnsure } from "@loft/client/projects/standing";
import type { Stand } from "@loft/client/projects/standing";
import { pathOf } from "@loft/client/projects/threadList";
import type { Branch } from "@loft/client/projects/threadList";
import { cn } from "@loft/ui/utils";
import * as Elapsed from "@loft/utils/Elapsed";
import { wakeTime } from "@loft/utils/wallClock";

import { NextWords } from "#/components/sidebar/EndingWords.tsx";
import { Sign } from "#/components/sidebar/marks.tsx";

import { detailsOf } from "./Equipment.tsx";
import { RowContent } from "./RowContent.tsx";
import { itemId, useRowLayout } from "./layout.ts";
import type { Surface } from "./layout.ts";

interface BranchContentProps {
  readonly surface: Surface;
  readonly branch: Branch;
  readonly now: number;
  readonly stand: Stand | undefined;
  readonly isApart: boolean;
  readonly isSnoozed: boolean;
}

export function BranchContent({ surface, branch, stand, now, isApart, isSnoozed }: BranchContentProps) {
  const [layout] = useRowLayout(surface);
  const { project, threads, subagents, updatedAt, within, settledBecause, ending, isTold } = branch;
  const thread = aloneIn(branch);
  const shown = useIsUnsure() ? whileUnsure(stand) : stand;

  const words = cn("min-w-0 truncate text-faint-foreground", surface === "desktop" ? "text-xs" : "text-sm");
  const outcome = (
    <>
      {isApart && within.length > 0 && <span className="min-w-0 shrink-[1000000] truncate">{pathOf(within)}</span>}

      {settledBecause !== undefined ? (
        <span className={cn(words, "group-has-data-tells-outcome/details:hidden")}>{settledBecause}</span>
      ) : (
        isTold &&
        ending !== undefined && (
          <span className={words}>
            <span className="group-has-data-tells-outcome/details:hidden">{ending.because} · </span>
            <NextWords ending={ending} />
          </span>
        )
      )}

      {surface === "mobile" &&
        shown !== undefined &&
        shown.state !== "idle" &&
        shown.state !== "working" &&
        shown.state !== "finished" && (
          <span
            className={cn(
              "min-w-0 truncate",
              isFailedWorking(shown) || shown.state === "failed"
                ? "text-destructive-foreground"
                : shown.state === "needsYou" && "text-warning-foreground",
            )}
          >
            {standWords(shown, now)}
          </span>
        )}
    </>
  );

  return (
    <RowContent
      surface={surface}
      layout={layout}
      title={nameOf(branch)}
      speaksFor={thread?.id}
      isProject={branch.isProject}
      isPressing={stand?.unread === true || stand?.isBack === true}
      status={
        (shown !== undefined ||
          (layout.top.includes("status") && layout.top.some((token) => itemId(token) === "title"))) && (
          <Sign stand={stand} />
        )
      }
      time={isSnoozed ? wakeTime(project.snoozedUntil ?? now, now) : Elapsed.since(updatedAt, now)}
      outcome={outcome}
      threads={threads.length}
      subagents={subagents.filter(({ state }) => state === "running").length}
      {...detailsOf(project, thread)}
    />
  );
}

import { useShortcuts, withKeys } from "@loft/client/commands/context";
import { GLANCE } from "@loft/domain/Glance";
import type * as Project from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import { contextNotice } from "@loft/domain/usageWords";
import { Button } from "@loft/ui/button";
import { ButtonDot } from "@loft/ui/ButtonDot";
import { ScrollArea } from "@loft/ui/scroll-area";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { cn } from "@loft/ui/utils";
import { ListIcon, SquareMenuIcon } from "lucide-react";
import { useEffect, useEffectEvent } from "react";

import { ArrangeList } from "#/components/glance/ArrangeList.tsx";
import { BlockList } from "#/components/glance/BlockList.tsx";
import { GlanceContext } from "#/components/glance/GlanceContext.ts";
import type { ThreadGlance } from "#/components/glance/GlanceContext.ts";
import type { GlanceState } from "#/components/glance/useGlance.ts";
import { ThreadHead } from "#/components/phone/ThreadHead.tsx";
import { ThreadSheet } from "#/components/phone/ThreadSheet.tsx";
import { ThreadPanel } from "#/components/thread/ThreadPanel.tsx";
import { useInFront } from "#/dock/panel.ts";

interface GlanceProps {
  readonly state: GlanceState;
  readonly thread: Thread.Thread;
  readonly project: Project.Project;
  readonly about: ThreadGlance;
  /** Whether something lies over the top of the thread already. */
  readonly isBelowBar: boolean;
}

/**
 * What there is to know of a thread beside its conversation: blocks in a card at the upper right, with
 * its button at the end of the tabs.
 */
export function Glance({ state, thread, project, about, isBelowBar }: GlanceProps) {
  const { isBeside, isOpen, isArranging, toggle, arrange } = state;
  const { labelOf } = useShortcuts();
  const inFront = useInFront();
  const isPhone = useIsPhone();

  const startArranging = () => {
    arrange(true);
  };
  const what = isArranging ? (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1 p-1">
      <div className="flex h-8 items-center justify-between ps-2 pe-1">
        <h2 className="text-xs font-medium text-muted-foreground">Arrange</h2>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            arrange(false);
          }}
        >
          Done
        </Button>
      </div>
      <ArrangeList project={project} />
    </div>
  ) : (
    <GlanceContext value={about}>
      <BlockList thread={thread} project={project} onArrange={startArranging} />
      <p className="hidden px-3 pb-3 text-xs text-muted-foreground group-not-has-[[data-view]:not(:empty)]/glance:block">
        Nothing here yet
      </p>
    </GlanceContext>
  );

  // Whoever comes back from what they opened there wants the conversation.
  const leave = useEffectEvent(state.close);
  useEffect(() => {
    if (isPhone && !inFront) {
      leave();
    }
  }, [isPhone, inFront]);

  if (isPhone) {
    return (
      <>
        <ThreadHead thread={thread} project={project} isOpen={isOpen} onOpen={toggle} />
        <ThreadSheet thread={thread} project={project} open={inFront && isOpen} onClose={state.close}>
          <div className="group/glance select-none">{what}</div>
        </ThreadSheet>
      </>
    );
  }

  const notice = about.usage === undefined ? undefined : contextNotice(about.usage);
  const title = withKeys(GLANCE, labelOf("glance.toggle"));

  return (
    <ThreadPanel
      label={GLANCE}
      buttonLabel={notice === undefined ? GLANCE : `${GLANCE}. ${notice}`}
      title={notice === undefined ? title : `${title}\n${notice}`}
      icon={
        <>
          <SquareMenuIcon />
          {notice !== undefined && <ButtonDot tone="asks" />}
        </>
      }
      menu={() => [{ label: "Arrange…", icon: ListIcon, onSelect: startArranging }]}
      isOpen={isOpen}
      isBeside={isBeside}
      isBelowBar={isBelowBar}
      inFront={inFront}
      onToggle={toggle}
      className={cn(
        "group/glance grid grid-rows-[minmax(0,1fr)]",
        isBeside && "not-has-[[data-view]:not(:empty)]:not-data-arranging:hidden",
      )}
      data-arranging={isArranging ? "" : undefined}
      data-planned={isBeside ? "" : undefined}
    >
      <ScrollArea scrollFade className="min-h-0">
        {what}
      </ScrollArea>
    </ThreadPanel>
  );
}

import type * as Thread from "@loft/domain/Thread";
import { GLANCE } from "@loft/domain/Glance";
import type * as Project from "@loft/domain/Project";
import { Button } from "@loft/ui/button";
import { ContextMenu } from "@loft/ui/ContextMenu";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { ScrollArea } from "@loft/ui/scroll-area";
import { cn } from "@loft/ui/utils";
import { Fold } from "@loft/ui/Fold";
import { ListIcon, SquareMenuIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef } from "react";

import { useShortcuts, withKeys } from "@loft/client/commands/context";
import { ButtonDot } from "@loft/ui/ButtonDot";
import { ArrangeList } from "#/components/glance/ArrangeList.tsx";
import { BlockList } from "#/components/glance/BlockList.tsx";
import { GlanceContext } from "#/components/glance/GlanceContext.ts";
import type { ThreadGlance } from "#/components/glance/GlanceContext.ts";
import type { GlanceState } from "#/components/glance/useGlance.ts";
import { ThreadHead } from "#/components/phone/ThreadHead.tsx";
import { ThreadSheet } from "#/components/phone/ThreadSheet.tsx";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { InTabHeader } from "#/components/dock/tabHeader.tsx";
import { useInFront } from "#/dock/panel.ts";
import { contextNotice } from "@loft/domain/usageWords";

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
  const top = useRef<HTMLDivElement>(null);
  const cardElement = useRef<HTMLDivElement>(null);
  const { labelOf } = useShortcuts();
  const inFront = useInFront();
  const notice = about.usage === undefined ? undefined : contextNotice(about.usage);
  const isPhone = useIsPhone();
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
      <BlockList
        thread={thread}
        project={project}
        onArrange={() => {
          arrange(true);
        }}
      />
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
  const card = (
    <div
      ref={cardElement}
      tabIndex={-1}
      className={cn(
        "group/glance isolate grid grid-rows-[minmax(0,1fr)] overflow-hidden rounded-xl outline-none contain-paint",
        isBeside
          ? "max-h-full not-has-[[data-view]:not(:empty)]:not-data-arranging:hidden"
          : "glass-popup max-h-[min(calc(100dvh-6.5rem),calc(var(--available-height,100dvh)-1rem))]",
        isBeside && "border border-border/60 bg-background",
      )}
      data-arranging={isArranging ? "" : undefined}
      data-planned={isBeside ? "" : undefined}
    >
      <ScrollArea scrollFade className="min-h-0">
        {what}
      </ScrollArea>
    </div>
  );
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
  return (
    <>
      <div ref={top} className="absolute inset-x-0 top-0" />
      <Popover
        open={inFront && isOpen && !isBeside}
        onOpenChange={(open) => {
          if (open || !isBeside) {
            toggle();
          }
        }}
      >
        <InTabHeader>
          <ContextMenu
            render={<div className="contents" />}
            entries={() => [
              {
                label: "Arrange…",
                icon: ListIcon,
                onSelect: () => {
                  arrange(true);
                },
              },
            ]}
          >
            <PopoverTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={notice === undefined ? GLANCE : `${GLANCE}. ${notice}`}
                  aria-expanded={isOpen}
                  title={[withKeys(GLANCE, labelOf("glance.toggle")), ...(notice === undefined ? [] : [notice])].join(
                    "\n",
                  )}
                  className={cn(isOpen && "bg-accent text-foreground")}
                />
              }
            >
              <SquareMenuIcon />
              {notice !== undefined && <ButtonDot tone="asks" />}
            </PopoverTrigger>
          </ContextMenu>
        </InTabHeader>
        {isBeside && (
          <Fold
            lies
            open={isOpen}
            className={cn(
              "pointer-events-none absolute end-3 bottom-3 z-20 flex w-(--glance-width) flex-col *:pointer-events-auto",
              isBelowBar ? "top-16" : "top-3",
            )}
          >
            <aside aria-label={GLANCE} className="flex min-h-0 flex-col">
              {card}
            </aside>
          </Fold>
        )}
        <PopoverPopup
          aria-label={GLANCE}
          // It takes nothing from the page beside it, so tooltips go on there.
          data-slot="glance"
          // Not on its first button: that would look like something one is asked for.
          initialFocus={cardElement}
          anchor={top}
          align="end"
          alignOffset={4}
          side="bottom"
          sideOffset={0}
          collisionAvoidance={{ side: "shift", align: "shift", fallbackAxisSide: "none" }}
          variant="panel"
          padding="none"
        >
          {!isBeside && card}
        </PopoverPopup>
      </Popover>
    </>
  );
}

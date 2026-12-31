import { USUAL } from "@loft/domain/Theme";
import { Button } from "@loft/ui/button";
import { Fold } from "@loft/ui/Fold";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { ScrollArea } from "@loft/ui/scroll-area";
import { Sheet } from "@loft/ui/Sheet";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { cn } from "@loft/ui/utils";
import { SlidersHorizontalIcon, Undo2Icon, XIcon } from "lucide-react";
import { useRef } from "react";
import type { Ref } from "react";
import { useStore } from "zustand";

import { appearance, useChosen } from "#/appearance/appearance.ts";
import { InTabHeader } from "#/components/dock/tabHeader.tsx";
import { AskedFields } from "#/components/view/AskedFields.tsx";
import type { Viewing } from "#/components/view/useViewing.ts";
import { ViewFields } from "#/components/view/ViewFields.tsx";
import { useInFront } from "#/dock/panel.ts";

const VIEW = "View";
const NOTHING = { none: "None in this thread yet", same: "No difference in this view" } as const;
const MOMENTS = { during: "While the agent works", over: "Once it is done" } as const;

/** Its head and its foot stay, and what is between them scrolls. */
const PARTS = "grid min-h-0 grid-rows-[auto_minmax(0,1fr)_auto]";

interface ThreadViewCardProps {
  readonly viewing: Viewing;
  /** Whether there is room for it beside the text. */
  readonly isBeside: boolean;
  /** Whether something lies over the top of the thread already. */
  readonly isBelowBar: boolean;
  /** What it is in on a phone, where it lies over the lower part of the thread. */
  readonly sheet: Ref<HTMLDivElement>;
}

/** All of it, and what is to be told of the thread meanwhile. */
function Fields({ viewing, onClose }: Pick<ThreadViewCardProps, "viewing"> & { readonly onClose?: () => void }) {
  const { says: said, say, point } = viewing;
  const { answers, questions, answeredQuestions } = useChosen();
  const isAskedChanged =
    answers !== USUAL.answers || questions !== USUAL.questions || answeredQuestions !== USUAL.answeredQuestions;
  const says = useStore(viewing.here, ({ nothing, moment }) =>
    nothing !== undefined ? NOTHING[nothing] : moment !== undefined ? MOMENTS[moment] : undefined,
  );
  return (
    <>
      <div className="flex h-10 shrink-0 items-center gap-1 px-1 ps-3 max-md:h-12 max-md:ps-4">
        <h2 className="text-xs font-medium text-muted-foreground max-md:text-lg max-md:font-semibold max-md:text-foreground">
          {VIEW}
        </h2>
        <span className="truncate text-xs text-muted-foreground/70 max-md:text-sm">for all threads</span>
        {onClose !== undefined && (
          <Button size="icon-xs" variant="ghost-muted" aria-label="Close" className="ms-auto" onClick={onClose}>
            <XIcon />
          </Button>
        )}
      </div>
      <ScrollArea scrollFade className="min-h-0">
        <div className="grid grid-cols-[minmax(0,1fr)] px-1">
          <ViewFields says={said} onSay={say} onPoint={point} />
          <AskedFields />
        </div>
      </ScrollArea>
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-t ps-3 pe-1.5 text-xs text-muted-foreground max-md:h-12 max-md:text-sm">
        <span role="status" className="min-w-0 truncate">
          {says}
        </span>
        <Button
          size="xs"
          variant="ghost-muted"
          disabled={Object.keys(said).length === 0 && !isAskedChanged}
          onClick={() => {
            say({});
            if (isAskedChanged) {
              appearance.choose({
                answers: USUAL.answers,
                questions: USUAL.questions,
                answeredQuestions: USUAL.answeredQuestions,
              });
            }
          }}
        >
          <Undo2Icon />
          Reset
        </Button>
      </div>
    </>
  );
}

/** What of an agent's work threads show, beside one: it changes as somebody looks at it. */
export function ThreadViewCard({ viewing, isBeside, isBelowBar, sheet }: ThreadViewCardProps) {
  const { isOpen, setIsOpen } = viewing;
  const top = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const isPhone = useIsPhone();
  const inFront = useInFront();
  if (isPhone) {
    return (
      <Sheet
        isClear
        ref={sheet}
        open={inFront && isOpen}
        label={VIEW}
        onOpenChange={setIsOpen}
        className="max-h-[58%] sideways:max-h-[72%]"
      >
        <div className={PARTS}>
          <Fields
            viewing={viewing}
            onClose={() => {
              setIsOpen(false);
            }}
          />
        </div>
      </Sheet>
    );
  }
  const what = (
    <div
      ref={card}
      tabIndex={-1}
      className={cn(
        PARTS,
        "isolate overflow-hidden rounded-xl outline-none select-none contain-paint",
        isBeside
          ? "max-h-full border border-border/60 bg-background"
          : "glass-popup max-h-[min(calc(100dvh-6.5rem),calc(var(--available-height,100dvh)-1rem))]",
      )}
    >
      <Fields viewing={viewing} />
    </div>
  );
  return (
    <>
      <div ref={top} className="absolute inset-x-0 top-0" />
      <Popover
        open={inFront && isOpen && !isBeside}
        onOpenChange={(open) => {
          if (open || !isBeside) {
            setIsOpen(!isOpen);
          }
        }}
      >
        <InTabHeader>
          <PopoverTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={VIEW}
                title={VIEW}
                aria-expanded={isOpen}
                className={cn(isOpen && "bg-accent text-foreground")}
              />
            }
          >
            <SlidersHorizontalIcon />
          </PopoverTrigger>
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
            <aside aria-label={VIEW} className="flex min-h-0 flex-col">
              {what}
            </aside>
          </Fold>
        )}
        <PopoverPopup
          aria-label={VIEW}
          data-slot="glance"
          initialFocus={card}
          anchor={top}
          align="end"
          alignOffset={4}
          side="bottom"
          sideOffset={0}
          collisionAvoidance={{ side: "shift", align: "shift", fallbackAxisSide: "none" }}
          variant="panel"
          padding="none"
        >
          {!isBeside && what}
        </PopoverPopup>
      </Popover>
    </>
  );
}

import { Popover } from "@base-ui/react/popover";
import { autoUpdate, getOverflowAncestors } from "@floating-ui/react-dom";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import { cn } from "#/base/utils.ts";

/** Between a target and its ring. */
const ROOM = 6;
/** And between that and the words. */
const GAP = 10;
/** What the ring and the words leave free at the edges of the window. */
const EDGE = { ring: 4, words: 12 };

const inset = ({ x, y, width, height }: DOMRect, by: number) =>
  new DOMRect(x + by, y + by, width - 2 * by, height - 2 * by);

/** The part of an element that its scrollers and the window let through, with some room around it. */
function inSight(target: Element): DOMRect {
  const boxes = [
    inset(target.getBoundingClientRect(), -ROOM),
    inset(new DOMRect(0, 0, window.innerWidth, window.innerHeight), EDGE.ring),
    // What the body hides is hidden by the window, and it may have no height itself.
    ...getOverflowAncestors(target).flatMap((one) =>
      one instanceof Element && one !== document.body ? [one.getBoundingClientRect()] : [],
    ),
  ];
  const left = Math.max(...boxes.map((box) => box.left));
  const top = Math.max(...boxes.map((box) => box.top));
  const right = Math.min(...boxes.map((box) => box.right));
  const bottom = Math.min(...boxes.map((box) => box.bottom));
  return new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top));
}

/** What Floating UI follows. One that has just gone is where it was last, and the ring can go on from there. */
function makeAnchor(target: Element) {
  let last = new DOMRect();
  return {
    contextElement: target,
    getBoundingClientRect: () => {
      last = target.isConnected ? inSight(target) : last;
      return last;
    },
  };
}
type Anchor = ReturnType<typeof makeAnchor>;

interface Seen {
  readonly anchor: Anchor;
  readonly box: DOMRect;
  /** Whether it is on its way there from the target before. What only scrolls is followed at once. */
  readonly isGliding: boolean;
}

/** Around the target, with a shade over all else that lets every press through. */
function Ring({ anchor }: { readonly anchor: Anchor }) {
  const ring = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState<Seen>();

  useLayoutEffect(
    () =>
      ring.current === null
        ? undefined
        : autoUpdate(anchor, ring.current, () => {
            const box = anchor.getBoundingClientRect();
            setSeen((before) => ({
              anchor,
              box,
              isGliding: before !== undefined && (before.isGliding || before.anchor !== anchor),
            }));
          }),
    [anchor],
  );

  const { x: left = 0, y: top = 0, width = 0, height = 0 } = seen?.box ?? {};
  return (
    <div
      ref={ring}
      aria-hidden
      data-slot="spotlight-ring"
      className={cn(
        "pointer-events-none fixed z-50 rounded-xl border-2 border-primary shadow-[0_0_0_4px_color-mix(in_oklch,var(--primary)_24%,transparent),0_0_0_200vmax_rgb(0_0_0/48%)] duration-200 ease-out motion-reduce:transition-none dark:shadow-[0_0_0_4px_color-mix(in_oklch,var(--primary)_24%,transparent),0_0_0_200vmax_rgb(0_0_0/62%)] starting:opacity-0",
        seen?.isGliding === true ? "transition-[opacity,left,top,width,height]" : "transition-opacity",
        (width === 0 || height === 0) && "invisible",
      )}
      style={{ left, top, width, height }}
      onTransitionEnd={({ propertyName }) => {
        if (propertyName !== "opacity") {
          setSeen((now) => now && { ...now, isGliding: false });
        }
      }}
    />
  );
}

interface SpotlightProps {
  /** What is meant. It has to be on the page already, and stand still. */
  readonly target: Element;
  /** Over the title, in small: which one of several it is, and a way out. */
  readonly head?: ReactNode;
  readonly title: string;
  readonly children: ReactNode;
  readonly actions: ReactNode;
  /** Where the words stand if there is room. */
  readonly side?: Popover.Positioner.Props["side"];
  /** Whether the focus stays where it is, as where the person is to write something. */
  readonly leavesFocus?: boolean;
  /** Escape was pressed, with nothing open over it. */
  readonly onLeave: () => void;
}

/**
 * Points at a part of the page with a few words beside it, and the page can be used meanwhile. What opens later, such as a
 * dialog, lies over it: so it is no `PopoverPopup`, which lies over dialogs.
 */
export function Spotlight({
  target,
  head,
  title,
  children,
  actions,
  side = "bottom",
  leavesFocus = false,
  onLeave,
}: SpotlightProps) {
  const anchor = useMemo(() => makeAnchor(target), [target]);
  const words = useRef<HTMLDivElement>(null);

  return (
    <Popover.Root
      open
      onOpenChange={(_open, { reason }) => {
        if (reason === "escape-key") {
          onLeave();
        }
      }}
    >
      <Popover.Portal>
        <Ring anchor={anchor} />
        <Popover.Positioner
          // The ring goes from one target to the next, and the words come anew beside each.
          key={title}
          anchor={anchor}
          side={side}
          align={side === "left" || side === "right" ? "start" : "end"}
          // With no room above the target or below it, they are in the middle of it.
          sideOffset={({ side: shown, anchor: { height }, positioner }) =>
            (shown === "top" || shown === "bottom") &&
            height + positioner.height + GAP + EDGE.words + EDGE.ring > window.innerHeight
              ? -(height + positioner.height) / 2
              : GAP
          }
          collisionPadding={EDGE.words}
          sticky
          className="z-50 max-w-(--available-width)"
        >
          <Popover.Popup
            ref={words}
            data-slot="spotlight"
            // Not its first button, which may lead out of it.
            initialFocus={leavesFocus ? false : words}
            finalFocus={false}
            className="flex max-h-(--available-height) w-88 max-w-full flex-col gap-2.5 overflow-y-auto rounded-xl border bg-card p-4 text-foreground shadow-xl transition-opacity duration-200 outline-none motion-reduce:transition-none starting:opacity-0 [-webkit-app-region:no-drag]"
          >
            {head !== undefined && (
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">{head}</div>
            )}
            <div className="space-y-1">
              <Popover.Title className="text-sm font-semibold tracking-tight">{title}</Popover.Title>
              <Popover.Description
                render={<div />}
                className="text-xs leading-relaxed text-pretty text-muted-foreground"
              >
                {children}
              </Popover.Description>
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2.5">{actions}</div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

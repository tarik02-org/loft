import { Popover } from "@base-ui/react/popover";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import type { ComponentProps, ReactNode } from "react";

import { ringOf, SpotlightRing } from "#/base/SpotlightRing.tsx";
import type { SpotlightPlace } from "#/base/spotlightPlace.ts";
import { cn } from "#/base/utils.ts";

/** Between the ring and the words. */
const GAP = 10;
/** What the words leave free at the edges of the window. */
const EDGE = 12;

interface GliderProps extends ComponentProps<"div"> {
  readonly place: SpotlightPlace;
  /** Another one for each target that the words go to; nothing on the way, where they stay as they are. */
  readonly goal: object | undefined;
}

/** Has the words go to where Base UI puts them, from where they were. What only scrolls is followed at once. */
function Glider({ place: { words: place, timing: timingNow }, goal, style, children, ...props }: GliderProps) {
  const element = useRef<HTMLDivElement>(null);
  const drawn = useRef<object>(undefined);
  const isPlaced = style?.opacity !== 0;
  const at = style?.transform;

  useLayoutEffect(() => {
    const own = element.current;
    if (!isPlaced || at === undefined || own === null) {
      return;
    }
    const from = place.now();
    // It is in a layer that begins at the corner of the window. To measure it would have all of it laid out once more.
    const { e: x, f: y } = new DOMMatrixReadOnly(at);
    const back = from && `translate(${from.x - x}px, ${from.y - y}px)`;
    if (goal === undefined && from !== undefined && back !== undefined) {
      for (const moving of own.getAnimations()) {
        moving.cancel();
      }
      own.style.transform = back;
      place.go(from);
      return;
    }
    own.style.transform = "";
    if (from?.x === x && from.y === y) {
      return;
    }
    const timing = timingNow();
    const glides = drawn.current !== goal || place.isGoing();
    drawn.current = goal;
    place.go(
      { x, y },
      back !== undefined && glides && timing ? own.animate({ transform: [back, "none"] }, timing) : undefined,
    );
    if (from === undefined && timing) {
      own.animate({ opacity: ["0", "1"] }, timing);
    }
  }, [at, goal, isPlaced, place, timingNow]);

  return (
    <div {...props} style={style}>
      <div ref={element} className="max-w-full will-change-transform">
        {children}
      </div>
    </div>
  );
}

interface SpotlightProps {
  /** What is meant. Nothing while it is not there yet, or does not stand still: the shade is closed until then. */
  readonly target: Element | undefined;
  /** The same one for all that follow each other. */
  readonly place: SpotlightPlace;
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
 * dialog, lies over it: so it is no `PopoverPopup`, which lies over dialogs. Only on the way to the next target nothing
 * does, as that may be in a dialog which opens now.
 */
export function Spotlight({
  target,
  place,
  head,
  title,
  children,
  actions,
  side = "bottom",
  leavesFocus = false,
  onLeave,
}: SpotlightProps) {
  const words = useRef<HTMLDivElement>(null);
  const anchor = useMemo(
    () => ({
      ...(target && { contextElement: target }),
      getBoundingClientRect: () => {
        const ring = (target?.isConnected === true ? ringOf(target)?.at : undefined) ?? place.ring.now();
        return ring === undefined
          ? new DOMRect()
          : new DOMRect(ring.left, ring.top, ring.right - ring.left, ring.bottom - ring.top);
      },
    }),
    [target, place],
  );
  const heard = useRef(title);
  useEffect(() => {
    // Whoever has done something in the page to come here has the focus there.
    if (heard.current !== title && !leavesFocus && words.current?.contains(document.activeElement) === false) {
      words.current.focus({ preventScroll: true });
    }
    heard.current = title;
  }, [title, leavesFocus]);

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
        <div className={cn("spotlight pointer-events-none fixed inset-0", target === undefined ? "z-60" : "z-50")}>
          <SpotlightRing target={target} place={place} />
          <Popover.Positioner
            anchor={anchor}
            side={side}
            align={side === "left" || side === "right" ? "start" : "end"}
            // With no room above the target or below it, they are in the middle of it.
            sideOffset={({ side: shown, anchor: { height }, positioner }) =>
              (shown === "top" || shown === "bottom") && height + positioner.height + GAP + EDGE > window.innerHeight
                ? -(height + positioner.height) / 2
                : GAP
            }
            collisionPadding={EDGE}
            sticky
            className="pointer-events-auto max-w-(--available-width)"
            render={(props) => <Glider {...props} place={place} goal={target && anchor} />}
          >
            <Popover.Popup
              ref={words}
              data-slot="spotlight"
              data-coming={target === undefined ? "" : undefined}
              // Not its first button, which may lead out of it.
              initialFocus={leavesFocus ? false : words}
              finalFocus={false}
              className="flex max-h-(--available-height) w-88 max-w-full flex-col gap-2.5 overflow-y-auto rounded-xl border bg-card p-4 text-foreground shadow-xl outline-none [-webkit-app-region:no-drag]"
            >
              {head !== undefined && (
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">{head}</div>
              )}
              <div aria-live="polite" className="space-y-1">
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
        </div>
      </Popover.Portal>
    </Popover.Root>
  );
}

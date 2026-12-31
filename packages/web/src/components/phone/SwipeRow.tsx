import { cn } from "@loft/ui/utils";
import { useDrag } from "@use-gesture/react";
import { useEffect, useRef, useState } from "react";
import type { ComponentType, ReactNode } from "react";

export interface SwipeAction {
  readonly label: string;
  readonly icon: ComponentType<{ readonly className?: string }>;
  readonly tone: "good" | "later" | "plain";
  readonly run: () => void;
}

interface SwipeRowProps {
  /** What a finger that goes to the right uncovers. */
  readonly start?: SwipeAction | undefined;
  /** The same for the left. The last one is at the edge. */
  readonly end: ReadonlyArray<SwipeAction>;
  readonly children: ReactNode;
}

const TONES = {
  good: "bg-success/20 text-success-foreground",
  later: "bg-info/20 text-info-foreground",
  plain: "bg-secondary text-muted-foreground",
} as const;

/** How wide a button is, in pixels. */
const WIDE = 76;
/** So far it has to go to stay open, or to go back. */
const ENOUGH = WIDE / 2;

/** Has the one go back that is open, as another is touched. */
let closeOpen: ((at: number) => void) | undefined;

/**
 * A row that a finger moves aside, with what can be done to it below. Past the middle of the screen the one at the edge
 * is done at once. The menu of the row has all of it too.
 */
export function SwipeRow({ start, end, children }: SwipeRowProps) {
  const row = useRef<HTMLDivElement>(null);
  /** How far it is aside while it rests. */
  const [at, setAt] = useState(0);
  const [isMoving, setIsMoving] = useState(false);
  /** Whose buttons are uncovered. */
  const [side, setSide] = useState<"start" | "end">("start");
  useEffect(
    () => () => {
      if (closeOpen === setAt) {
        closeOpen = undefined;
      }
    },
    [],
  );
  const bind = useDrag(
    ({ first, last, tap, offset: [x] }) => {
      const element = row.current;
      if (element === null || tap) {
        return;
      }
      if (first) {
        if (closeOpen !== setAt) {
          closeOpen?.(0);
        }
        closeOpen = setAt;
        setIsMoving(true);
      }
      setSide(x > 0 ? "start" : "end");
      element.style.translate = `${x}px`;
      if (!last) {
        return;
      }
      setIsMoving(false);
      const open = x > 0 ? WIDE : -end.length * WIDE;
      const isDone = Math.abs(x) > Math.max(window.innerWidth / 2, Math.abs(open));
      const rests = isDone || Math.abs(x) < (at === 0 ? ENOUGH : Math.abs(open) - ENOUGH) ? 0 : open;
      element.style.translate = `${rests}px`;
      setAt(rests);
      if (isDone) {
        (x > 0 ? start : end.at(-1))?.run();
      }
    },
    {
      axis: "x",
      filterTaps: true,
      from: () => [at, 0],
      bounds: { ...(start === undefined ? { right: 0 } : {}), ...(end.length === 0 ? { left: 0 } : {}) },
      pointer: { capture: false },
    },
  );
  const button = ({ label, icon: Icon, tone, run }: SwipeAction) => (
    <button
      key={label}
      type="button"
      // Whoever does not draw it aside has it in the menu.
      tabIndex={-1}
      style={{ width: WIDE }}
      className={cn(
        "flex cursor-pointer flex-col items-center justify-center gap-1 text-xs font-medium",
        side === "end" && TONES[tone],
      )}
      onClick={() => {
        setAt(0);
        run();
      }}
    >
      <Icon className="size-5.5" />
      {label}
    </button>
  );
  return (
    <div {...bind()} className="relative touch-pan-y overflow-hidden rounded-(--control-radius)">
      {(isMoving || at !== 0) && (
        <div
          className={cn(
            "absolute inset-0 flex",
            side === "end" ? "justify-end" : start !== undefined && TONES[start.tone],
          )}
        >
          {side === "end" ? end.map(button) : start !== undefined && button(start)}
        </div>
      )}
      <div
        ref={row}
        style={{ translate: `${at}px` }}
        className={cn(
          "relative bg-background",
          !isMoving &&
            "transition-[translate] duration-(--fold-duration) ease-(--fold-ease) motion-reduce:transition-none",
        )}
        onClickCapture={(event) => {
          if (at !== 0) {
            event.preventDefault();
            event.stopPropagation();
            setAt(0);
          }
        }}
      >
        {children}
      </div>
    </div>
  );
}

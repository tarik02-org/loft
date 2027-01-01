import { useLayoutEffect, useRef, useState } from "react";
import type { ComponentProps, PointerEvent } from "react";

import { mostOf, paneWidth, widthByKey } from "#/scroll/paneWidth.ts";
import { onResize } from "#/page/onResize.ts";
import { cn } from "#/base/utils.ts";

/** What keeps how wide a pane is: `null` until a person has dragged its border. */
export interface PaneSize {
  readonly width: number | null;
  readonly setWidth: (width: number | null) => void;
}

interface SidePaneProps extends Omit<ComponentProps<"div">, "style" | "ref"> {
  /** What the border resizes, for screen readers. */
  readonly label: string;
  /** Before or after what it belongs to, in the same row. */
  readonly side: "start" | "end";
  readonly size: PaneSize;
  readonly usual: number;
  readonly least?: number;
}

interface Drag {
  readonly from: number;
  readonly before: number;
}

/** A pane whose border can be dragged. */
export function SidePane({
  label,
  side,
  size: { width: chosen, setWidth },
  usual,
  least = 160,
  className,
  children,
  ...props
}: SidePaneProps) {
  const pane = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  /** While it is dragged. It is kept once at the end. */
  const [dragged, setDragged] = useState<number>();
  const drag = useRef<Drag>(undefined);
  useLayoutEffect(() => {
    const row = pane.current?.parentElement ?? null;
    if (row === null) {
      return undefined;
    }
    const measure = () => {
      setRoom(row.clientWidth);
    };
    measure();
    return onResize([row], measure);
  }, []);
  const limits = { usual, least, room };
  const width = paneWidth(dragged ?? chosen, limits);
  const widthAt = ({ clientX }: PointerEvent, { from, before }: Drag) =>
    paneWidth(before + (clientX - from) * (side === "start" ? 1 : -1), limits);
  const end = () => {
    drag.current = undefined;
    setDragged(undefined);
  };
  return (
    <div
      ref={pane}
      style={{ width }}
      className={cn("relative flex shrink-0 flex-col", side === "start" ? "border-e" : "border-s", className)}
      {...props}
    >
      {children}
      <div
        role="separator"
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the arrow keys resize this pane
        tabIndex={0}
        aria-label={label}
        aria-orientation="vertical"
        aria-valuenow={width}
        aria-valuemin={least}
        aria-valuemax={mostOf(limits)}
        data-dragged={dragged === undefined ? undefined : ""}
        className={cn(
          // As the borders of the dock. It begins at the line and never lies before it, where the scrollbar of what is
          // on that side is.
          "absolute inset-y-0 z-10 w-1 cursor-col-resize touch-none outline-none transition-colors duration-100 select-none after:absolute after:inset-y-0 after:start-0 after:w-2 hover:bg-ring focus-visible:bg-ring data-dragged:bg-ring pointer-coarse:after:w-4",
          side === "start" ? "start-full" : "-start-px",
        )}
        onPointerDown={(event) => {
          if (event.button === 0) {
            // Not a selection of the text beside it.
            event.preventDefault();
            event.currentTarget.focus({ preventScroll: true });
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { from: event.clientX, before: width };
          }
        }}
        onPointerMove={(event) => {
          if (drag.current !== undefined && (dragged !== undefined || event.clientX !== drag.current.from)) {
            setDragged(widthAt(event, drag.current));
          }
        }}
        onPointerUp={(event) => {
          // A press that moved nothing chooses nothing.
          if (drag.current !== undefined && dragged !== undefined) {
            setWidth(widthAt(event, drag.current));
          }
          end();
        }}
        onLostPointerCapture={end}
        onDoubleClick={() => {
          setWidth(null);
        }}
        onKeyDown={(event) => {
          const next = widthByKey(event, width, side, limits);
          if (next !== undefined && !event.altKey && !event.ctrlKey && !event.metaKey) {
            event.preventDefault();
            setWidth(next);
          }
        }}
      />
    </div>
  );
}

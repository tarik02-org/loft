import { BlendIcon, ContrastIcon, GripVerticalIcon, SquareSplitHorizontalIcon } from "lucide-react";
import { useRef } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent } from "react";

import { cn } from "#/base/utils.ts";
import { CONTROLS } from "#/media/controls.ts";
import type { Size } from "#/media/zoom.ts";

export type { Size };

/** How two pictures are compared that lie over each other. */
export type Way = "swipe" | "overlay" | "difference";

export const WAYS = [
  { id: "swipe", name: "Swipe", icon: SquareSplitHorizontalIcon },
  { id: "overlay", name: "Overlay", icon: BlendIcon },
  { id: "difference", name: "Difference", icon: ContrastIcon },
] as const;

export interface Layer {
  readonly url: string;
  readonly size: Size;
}
export interface Pair {
  readonly before: Layer;
  readonly now: Layer;
}

/** What both take in one scale, from the same top left corner. */
export const sizeOfBoth = ({ before, now }: Pair): Size => ({
  width: Math.max(before.size.width, now.size.width),
  height: Math.max(before.size.height, now.size.height),
});
export const isResized = ({ before, now }: Pair): boolean =>
  before.size.width !== now.size.width || before.size.height !== now.size.height;

/** What a key does to the divider. */
const STEPS: Readonly<Record<string, (share: number) => number>> = {
  ArrowLeft: (share) => share - 0.02,
  ArrowDown: (share) => share - 0.02,
  ArrowRight: (share) => share + 0.02,
  ArrowUp: (share) => share + 0.02,
  PageDown: (share) => share - 0.1,
  PageUp: (share) => share + 0.1,
  Home: () => 0,
  End: () => 1,
};

export const sayShare = (share: number): string => `${Math.round(share * 100)}%`;

interface ComparisonProps {
  readonly pair: Pair;
  readonly way: Way;
  /** Where the divider is, or how much of the new one is seen: from 0 to 1. */
  readonly share: number;
  /** Which of them can't be drawn. */
  readonly onError: (url: string) => void;
}

/** One picture over the other. It takes the size of what it is in, which has the proportions of both together. */
export function Comparison({ pair, way, share, onError }: ComparisonProps) {
  const both = sizeOfBoth(pair);
  const layer = ({ url, size }: Layer, style: CSSProperties) => (
    <span className="absolute inset-0" style={style}>
      <img
        src={url}
        alt=""
        draggable={false}
        className={cn("absolute top-0 left-0 max-w-none", way !== "difference" && "picture-ground")}
        style={{ width: `${(size.width / both.width) * 100}%`, height: `${(size.height / both.height) * 100}%` }}
        onError={() => {
          onError(url);
        }}
      />
    </span>
  );
  const styles = {
    // Neither shows through the other where it is transparent.
    swipe: [{ clipPath: `inset(0 ${(1 - share) * 100}% 0 0)` }, { clipPath: `inset(0 0 0 ${share * 100}%)` }],
    overlay: [{ opacity: 1 - share }, { opacity: share, mixBlendMode: "plus-lighter" }],
    difference: [{}, { mixBlendMode: "difference" }],
  } as const satisfies Record<Way, readonly [CSSProperties, CSSProperties]>;
  const [before, now] = styles[way];
  return (
    // What only one of them covers stands out from the ground of both.
    <span className={cn("absolute inset-0 block", way === "difference" ? "bg-black" : "bg-background")}>
      <span className="absolute inset-0 isolate">
        {layer(pair.before, before)}
        {layer(pair.now, now)}
      </span>
    </span>
  );
}

/** How far along the picture the pointer is. */
const placeOf = ({ clientX, currentTarget }: PointerEvent<HTMLElement>) => {
  const { left, width } = (currentTarget.parentElement ?? currentTarget).getBoundingClientRect();
  return (clientX - left) / width;
};

interface DividerProps {
  readonly share: number;
  readonly onShare: (share: number) => void;
}

/** Between what is before and after, to drag over the picture that it is put into. */
export function Divider({ share, onShare }: DividerProps) {
  /** How far beside the line it was taken hold of. */
  const held = useRef(0);
  const tell = (next: number) => {
    onShare(Math.min(1, Math.max(0, next)));
  };
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label="Divider between before and after"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(share * 100)}
      {...{ [CONTROLS]: "" }}
      className="group/divider absolute inset-y-0 z-1 flex w-11 -translate-x-1/2 cursor-ew-resize touch-none items-center justify-center outline-none select-none"
      style={{ left: `${share * 100}%` }}
      onPointerDown={(event) => {
        if (event.button === 0) {
          held.current = placeOf(event) - share;
          event.currentTarget.setPointerCapture(event.pointerId);
        }
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          tell(placeOf(event) - held.current);
        }
      }}
      onKeyDown={(event: KeyboardEvent) => {
        const step = STEPS[event.key];
        if (step !== undefined && !event.ctrlKey && !event.metaKey && !event.altKey) {
          event.preventDefault();
          tell(step(share));
        }
      }}
    >
      <span className="absolute inset-y-0 w-0.5 bg-white shadow-[0_0_0_1px_rgb(0_0_0/0.4)]" />
      <span className="relative flex h-8 w-5 items-center justify-center rounded-md bg-white text-black shadow-md group-focus-visible/divider:ring-2 group-focus-visible/divider:ring-ring">
        <GripVerticalIcon className="size-4" />
      </span>
    </div>
  );
}

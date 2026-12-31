import { Slider as SliderPrimitive } from "@base-ui/react/slider";
import { useRef } from "react";

import { cn } from "#/base/utils.ts";

interface SliderProps {
  readonly "aria-label": string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  /** Told of each step on the way. */
  readonly onChange: (value: number) => void;
  /** How the value is read out, with its unit. */
  readonly say?: (value: number) => string;
  /** What the track shows instead of how far it is, in CSS: for a color, those there are to choose from. */
  readonly track?: string | undefined;
  readonly className?: string;
}

/** Where along something a pointer is, as a value. */
const valueAt = (
  x: number,
  { left, width }: DOMRect,
  { min, max, step }: Pick<SliderProps, "min" | "max" | "step">,
) => {
  const share = Math.min(1, Math.max(0, (x - left) / width));
  return Math.min(max, min + Math.round((share * (max - min)) / step) * step);
};

/** A number, by how far along it is. The browser's own is drawn by the system, and looks like nothing else here. */
export function Slider({ value, onChange, say, track, className, "aria-label": label, ...range }: SliderProps) {
  /** Where it was when it was taken hold of: what is changed may move it, and it is not to run from the pointer. */
  const held = useRef<DOMRect>(undefined);
  const tell = (x: number) => {
    if (held.current !== undefined) {
      const next = valueAt(x, held.current, range);
      if (next !== value) {
        onChange(next);
      }
    }
  };
  return (
    <SliderPrimitive.Root
      {...range}
      value={value}
      thumbAlignment="edge"
      className={cn("w-full min-w-24", className)}
      onValueChange={(next) => {
        // By keys. What a pointer does is told below.
        if (held.current === undefined) {
          onChange(next);
        }
      }}
    >
      <SliderPrimitive.Control
        className="flex h-6 w-full touch-none items-center select-none pointer-coarse:h-9"
        onPointerDownCapture={(event) => {
          if (event.button === 0) {
            held.current = event.currentTarget.getBoundingClientRect();
            event.currentTarget.setPointerCapture(event.pointerId);
            tell(event.clientX);
          }
        }}
        onPointerMove={(event) => {
          tell(event.clientX);
        }}
        onLostPointerCapture={() => {
          held.current = undefined;
        }}
      >
        <SliderPrimitive.Track
          className={cn("h-1 w-full rounded-sm bg-input", track !== undefined && "h-2.5")}
          style={track === undefined ? undefined : { background: track }}
        >
          {track === undefined && <SliderPrimitive.Indicator className="rounded-sm bg-primary" />}
          <SliderPrimitive.Thumb
            aria-label={label}
            getAriaValueText={(_text, now) => say?.(now) ?? String(now)}
            className="size-3.5 rounded-full border-2 border-background bg-foreground outline-none has-focus-visible:ring-2 has-focus-visible:ring-ring pointer-coarse:size-5"
          />
        </SliderPrimitive.Track>
      </SliderPrimitive.Control>
    </SliderPrimitive.Root>
  );
}

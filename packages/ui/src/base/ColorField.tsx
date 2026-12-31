import { parseColor, toHex, writeColor } from "@loft/domain/color";
import type { Oklch } from "@loft/domain/color";
import { useState } from "react";

import { Input } from "#/base/input.tsx";
import { Popover, PopoverPopup, PopoverTrigger } from "#/base/popover.tsx";
import { Slider } from "#/base/slider.tsx";
import { cn } from "#/base/utils.ts";

interface ColorFieldProps {
  readonly label: string;
  /** As `parseColor` takes it. */
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** Without the field beside it, where there are many. */
  readonly isSmall?: boolean;
  /** Whether it is what was chosen, beside others that could be. */
  readonly isChosen?: boolean;
}

/** More than this no screen shows of most colors. */
const STRONGEST = 0.3;
const AT_ZERO: Oklch = { lightness: 0, chroma: 0, hue: 0 };
const PARTS = [
  { part: "lightness", label: "Lightness", max: 100, step: 0.5, digits: 0, unit: "%" },
  { part: "chroma", label: "Strength", max: STRONGEST, step: 0.005, digits: 3, unit: "" },
  { part: "hue", label: "Hue", max: 360, step: 1, digits: 0, unit: "°" },
] as const;

/** A color by hand, or by its number. The browser's own is a window of the system over the page. */
export function ColorField({ label, value, onChange, isSmall = false, isChosen = false }: ColorFieldProps) {
  const color = parseColor(value) ?? AT_ZERO;
  return (
    <span className="inline-flex items-center gap-1.5">
      <Popover>
        <PopoverTrigger
          aria-label={`${label}: ${toHex(color)}`}
          className={cn(
            "relative shrink-0 cursor-pointer rounded-sm border border-edge outline-none after:absolute after:-inset-1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
            isSmall ? "size-6" : "size-7",
            isChosen && "ring-2 ring-foreground ring-offset-2 ring-offset-card",
          )}
          style={{ background: value }}
        />
        <PopoverPopup side="bottom" align="end" className="w-64">
          <div className="grid gap-2">
            <p className="text-xs font-medium">{label}</p>
            {PARTS.map(({ part, label: name, max, step, digits, unit }) => (
              <label key={part} className="grid grid-cols-[4.5rem_1fr_2.5rem] items-center gap-2 text-xs">
                <span className="text-muted-foreground">{name}</span>
                <Slider
                  aria-label={`${name} of ${label}`}
                  value={Math.min(max, color[part])}
                  min={0}
                  max={max}
                  step={step}
                  track={trackOf(color, part, max)}
                  onChange={(next) => {
                    onChange(writeColor({ ...color, [part]: next }));
                  }}
                />
                <span className="text-end tabular-nums">
                  {color[part].toFixed(digits)}
                  {unit}
                </span>
              </label>
            ))}
            {isSmall && <Written label={label} color={color} onChange={onChange} />}
          </div>
        </PopoverPopup>
      </Popover>
      {!isSmall && <Written label={label} color={color} onChange={onChange} />}
    </span>
  );
}

/** What there is along a slider while the other two stay. */
function trackOf(color: Oklch, part: keyof Oklch, max: number): string {
  const steps = part === "hue" ? 12 : 6;
  const stops = Array.from({ length: steps + 1 }, (_, step) => writeColor({ ...color, [part]: (max * step) / steps }));
  return `linear-gradient(to right, ${stops.join(", ")})`;
}

/** Its number, which can be typed. What is no color yet is kept in the field, and not told. */
function Written({
  label,
  color,
  onChange,
}: {
  readonly label: string;
  readonly color: Oklch;
  readonly onChange: (value: string) => void;
}) {
  const [typed, setTyped] = useState<string>();
  const isWrong = typed !== undefined && parseColor(typed.trim()) === undefined;
  return (
    <Input
      size="compact"
      font="mono"
      className="w-24"
      aria-label={`${label} as a number`}
      aria-invalid={isWrong}
      spellCheck={false}
      value={typed ?? toHex(color)}
      onChange={({ currentTarget }) => {
        const next = currentTarget.value;
        setTyped(next);
        if (parseColor(next.trim()) !== undefined) {
          onChange(next.trim());
        }
      }}
      onBlur={() => {
        setTyped(undefined);
      }}
    />
  );
}

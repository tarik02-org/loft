import { FontName } from "@loft/domain/Theme";
import type { Range } from "@loft/domain/Theme";
import { BUNDLED, SYSTEM } from "#/theme/themeProperties.ts";
import type { Reading } from "#/theme/themeProperties.ts";
import { Button } from "#/base/button.tsx";
import { Input } from "#/base/input.tsx";
import { Select } from "#/base/select.tsx";
import { Note } from "#/base/notes.tsx";
import { Slider } from "#/base/slider.tsx";
import { useUnsaved } from "#/base/unsaved.tsx";
import * as Schema from "effect/Schema";
import { TriangleAlertIcon, Undo2Icon } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

import { hasFont } from "#/theme/fonts.ts";

/** Says it where something can hardly be read; nothing where all is well. */
export const Hard = ({ reading }: { readonly reading: Reading | undefined }) =>
  reading === undefined || reading.ratio >= reading.least ? null : (
    <span
      role="status"
      className="inline-flex items-center gap-1 text-xs whitespace-nowrap text-warning-foreground tabular-nums"
    >
      <TriangleAlertIcon aria-hidden className="size-3 shrink-0" />
      {(Math.floor(reading.ratio * 10) / 10).toFixed(1)}:1, better {reading.least}:1
    </span>
  );

interface ValueProps {
  readonly label: string;
  readonly reading?: Reading | undefined;
  /** Given when it is not what the theme began with. */
  readonly onReset: (() => void) | undefined;
  readonly children: ReactNode;
}

/** One value of a theme among others, with the way back. */
export const Value = ({ label, reading, onReset, children }: ValueProps) => (
  <div className="grid min-h-8 grid-cols-[8.5rem_minmax(0,1fr)_1.5rem] items-center gap-x-3 max-sm:grid-cols-[minmax(0,1fr)_1.5rem]">
    <span className="flex flex-wrap items-center gap-x-2 text-sm max-sm:col-span-2">{label}</span>
    <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      {children}
      <Hard reading={reading} />
    </span>
    {onReset === undefined ? <span /> : <ResetValue label={label} onReset={onReset} />}
  </div>
);

const ResetValue = ({ label, onReset }: { readonly label: string; readonly onReset: () => void }) => (
  <Button
    size="icon-micro"
    variant="ghost-muted"
    aria-label={`Reset ${label}`}
    title="Back to what the theme began with"
    onClick={onReset}
  >
    <Undo2Icon className="size-3" />
  </Button>
);

interface NumberControlProps {
  readonly label: string;
  readonly value: number;
  readonly range: Range;
  readonly unit?: string;
  readonly digits?: number;
  readonly track?: string;
  readonly onChange: (value: number) => void;
}

/** A slider with its number beside it. */
export function NumberControl({ label, value, range, unit = "", digits = 0, track, onChange }: NumberControlProps) {
  const [min, max, step] = range;
  const say = (now: number) => `${Number(now.toFixed(Math.max(digits, 2)))}${unit}`;
  return (
    <span className="flex min-w-0 flex-1 items-center gap-3">
      <Slider
        aria-label={label}
        value={value}
        min={min}
        max={max}
        step={step}
        say={say}
        track={track}
        onChange={(next) => {
          // Steps of a tenth add up to more digits than there are.
          onChange(Number(next.toFixed(4)));
        }}
      />
      <span className="w-14 shrink-0 text-end text-xs text-muted-foreground tabular-nums">
        {value.toFixed(digits)}
        {unit}
      </span>
    </span>
  );
}

const isFontName = Schema.is(FontName);
/** In the list, for one that is not in it. */
const ANOTHER = "another";

interface FontControlProps {
  readonly label: string;
  readonly kind: keyof typeof BUNDLED;
  readonly value: string;
  readonly onChange: (name: string) => void;
}

/** A font that the app brings along, or any that the device has, by its name. */
export function FontControl({ label, kind, value, onChange }: FontControlProps) {
  const names = new Set<string>([SYSTEM, ...BUNDLED[kind]]);
  const [isTyping, setIsTyping] = useState(false);
  const [typed, setTyped] = useState<string>();
  const isOther = isTyping || !names.has(value);
  const name = typed ?? (names.has(value) ? "" : value);
  useUnsaved(typed !== undefined && isFontName(name.trim()) && name.trim() !== value, {
    name: label,
    isUnsaved: () => true,
    canBeSaved: () => true,
    save: () => {
      onChange(name.trim());
      return Promise.resolve(true);
    },
    discard: () => {
      setTyped(undefined);
    },
  });
  return (
    <span className="grid min-w-0 flex-1 gap-1.5">
      <span className="flex flex-wrap items-center gap-2">
        <Select<string>
          aria-label={label}
          className="h-7 w-44 text-sm"
          value={isOther ? ANOTHER : value}
          options={[
            [SYSTEM, "The system's own"],
            ...BUNDLED[kind].map((one) => [one, one] as const),
            [ANOTHER, "Another, by its name…"],
          ]}
          onChange={(next) => {
            setTyped(undefined);
            setIsTyping(next === ANOTHER);
            if (next !== ANOTHER) {
              onChange(next);
            }
          }}
        />
        {isOther && (
          <Input
            size="compact"
            className="w-44"
            aria-label={`Name of the ${label.toLowerCase()}`}
            placeholder="Such as Segoe UI"
            autoFocus={isTyping}
            spellCheck={false}
            value={name}
            aria-invalid={name !== "" && !isFontName(name.trim())}
            onChange={({ currentTarget }) => {
              setTyped(currentTarget.value);
              const next = currentTarget.value.trim();
              // Half a name is no font, and the page would change its letters with each one typed.
              if (isFontName(next) && hasFont(next)) {
                onChange(next);
              }
            }}
            onBlur={() => {
              if (isFontName(name.trim())) {
                onChange(name.trim());
              }
            }}
          />
        )}
      </span>
      {isOther && name.trim() !== "" && isFontName(name.trim()) && !hasFont(name.trim()) && (
        <Note tone="warning" role="status">
          This device has no “{name.trim()}”, so it shows one of its own instead.
        </Note>
      )}
    </span>
  );
}

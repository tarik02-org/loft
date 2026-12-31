import { clampRgb, formatHex, modeLrgb, modeOklch, modeRgb, useMode, wcagContrast } from "culori/fn";

// Colors as people write them, and how well one is read on another. In OKLCH, where the same step looks the same.

export interface Oklch {
  /** In percent. */
  readonly lightness: number;
  readonly chroma: number;
  readonly hue: number;
}

const FORM =
  /^(?:#[\da-f]{6}|oklch\((?:\d{1,2}(?:\.\d{1,4})?|100(?:\.0{1,4})?)% (?:0(?:\.\d{1,4})?) \d{1,3}(?:\.\d{1,2})?\))$/i;
const STRONGEST = 0.4;

// It only knows the ways to write a color that it is told of, and reckons a contrast by the second one.
useMode(modeRgb);
useMode(modeLrgb);
const inOklch = useMode(modeOklch);

/** What a screen shows of it, which has no stronger colors. */
const shown = ({ lightness, chroma, hue }: Oklch) =>
  clampRgb({ mode: "oklch", l: lightness / 100, c: chroma, h: hue } as const);

/** Nothing for what is not written as `#1b6c3a` or `oklch(60% 0.11 165)`. */
export function parseColor(written: string): Oklch | undefined {
  const color = FORM.test(written) ? inOklch(written.toLowerCase()) : undefined;
  if (color === undefined || color.c > STRONGEST || (color.h ?? 0) > 360) {
    return undefined;
  }
  // A gray has no hue.
  return { lightness: color.l * 100, chroma: color.c, hue: color.h ?? 0 };
}

const short = (value: number, digits: number) => String(Number(value.toFixed(digits)));

/** With `share`, only so many percent of it cover what is behind. */
export const writeColor = ({ lightness, chroma, hue }: Oklch, share?: number): string =>
  `oklch(${short(Math.min(100, Math.max(0, lightness)), 2)}% ${short(chroma, 4)} ${short(hue, 2)}${share === undefined ? "" : ` / ${short(share, 2)}%`})`;

export const toHex = (color: Oklch): string => formatHex(shown(color));

/** From 1, the same, to 21, black on white: the ratio of WCAG. */
export const contrast = (one: Oklch, other: Oklch): number => wcagContrast(shown(one), shown(other));

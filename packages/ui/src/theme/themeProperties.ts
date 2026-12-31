import { contrast, parseColor, writeColor } from "@loft/domain/color";
import type { Oklch } from "@loft/domain/color";
import { CODE_COLORS, ROLES, TERMINAL_COLORS } from "@loft/domain/Theme";
import type { Look, Mode, Palette } from "@loft/domain/Theme";

// The one way from a theme to what the page is styled by. `theme.css` has the same names, with what the first built-in
// theme says; a test holds the two together.

/** Fonts that the app brings along, by the names that people know them by. */
export const BUNDLED = {
  sans: ["Golos Text", "Inter", "Geist", "Onest", "IBM Plex Sans"],
  mono: ["Geist Mono", "JetBrains Mono", "IBM Plex Mono"],
} as const;
/** Whatever the device has for its own programs. */
export const SYSTEM = "System";

const SYSTEM_FONTS = {
  sans: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
  mono: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
};
/** They have the room of the font they stand in for, so nothing jumps when that comes. */
const STAND_INS: Readonly<Record<string, string>> = {
  "Golos Text": "Golos Fallback",
  "Geist Mono": "Geist Mono Fallback",
};

function familyOf(name: string, kind: "sans" | "mono"): string {
  if (name === SYSTEM) {
    return SYSTEM_FONTS[kind];
  }
  const bundled: ReadonlyArray<string> = BUNDLED[kind];
  const names = [
    // A plain weight each, and no variable one.
    bundled.includes(name) && name !== "IBM Plex Mono" ? `${name} Variable` : name,
    ...(STAND_INS[name] === undefined ? [] : [STAND_INS[name]]),
  ];
  const others = kind === "sans" ? '"Segoe UI", system-ui, sans-serif' : "Consolas, ui-monospace, monospace";
  return `${names.map((one) => `"${one}"`).join(", ")}, ${others}`;
}

const BLACK: Oklch = { lightness: 0, chroma: 0, hue: 0 };
const WHITE: Oklch = { lightness: 100, chroma: 0, hue: 0 };
/** All in a theme were checked when it was made. */
const colorOf = (written: string): Oklch => parseColor(written) ?? BLACK;

/** What is made of a palette's few numbers. On light ground things stand out by being darker, and less of it does. */
const MIX = {
  light: {
    /** Shares of the tint. */
    card: 2 / 3,
    text: 5 / 3,
    quiet: 5 / 3,
    /** How much lighter or darker than the quiet text the faint one is. */
    faint: 3.5,
    popover: 0,
    code: 13 / 23,
    veils: { accent: 6, muted: 4, secondary: 5, input: 20, thumb: 22, pressed: 36 },
    /** What the lines around what floats, and of fields, have more than others. */
    edge: 6,
    field: 10,
    chosen: 14,
    selection: 24,
  },
  dark: {
    card: 1,
    text: 5 / 12,
    quiet: 2 / 3,
    faint: -7,
    popover: 1.2,
    code: 8 / 15,
    veils: { accent: 6, muted: 4, secondary: 5, input: 13, thumb: 20, pressed: 34 },
    edge: 4.5,
    field: 3.5,
    chosen: 24,
    selection: 38,
  },
} as const;

/** The grounds and the texts of a palette, by what they are for. */
function mixed(palette: Palette, mode: Mode) {
  const mix = MIX[mode];
  const { ground, hue, tint, card, message, text, quiet } = palette;
  const at = (lightness: number, share = 1): Oklch => ({
    lightness: Math.min(100, Math.max(0, lightness)),
    chroma: tint * share,
    hue,
  });
  return {
    grounds: {
      background: at(ground),
      sidebar: at(ground + palette.sidebar),
      card: at(ground + card, mix.card),
      popover: at(ground + card + mix.popover, mix.card),
      message: at(ground + message),
      code: at(ground + message * mix.code),
    },
    text: at(text, mix.text),
    quiet: at(quiet, mix.quiet),
    faint: at(quiet + mix.faint, mix.quiet),
    /** Lies over any ground, and covers so many percent of it. */
    veil: (share: number) => writeColor(mode === "dark" ? WHITE : at(20, 2), share),
  };
}

/** What is read worse than this is hard to read; marks, icons and large text are seen from the second on. */
export const READABLE = 4.5;
const VISIBLE = 3;

/** On a color. White where it can be read, as people expect it there. */
const onColor = (color: Oklch): Oklch =>
  contrast(WHITE, color) >= READABLE ? WHITE : { lightness: 14, chroma: 0.02, hue: color.hue };

type Properties = Readonly<Record<string, string>>;

/** The custom properties of a theme, by day or by night. */
export function propertiesOf(look: Look, mode: Mode): Properties {
  const palette = look[mode];
  const mix = MIX[mode];
  const { grounds, text, quiet, faint, veil } = mixed(palette, mode);
  const accent = colorOf(palette.accent);
  const roles = { good: "success", warning: "warning", danger: "destructive", info: "info" } as const;
  return {
    "--font-sans": familyOf(look.font, "sans"),
    "--font-mono": familyOf(look.mono, "mono"),
    "--font-size-page": `${look.size}px`,
    "--font-weight-medium": String(look.weight),
    "--font-size-prose": `${look.message}px`,
    "--leading-prose": String(look.leading),
    "--font-size-code-block": `${look.code}px`,
    "--font-size-terminal": `${look.code - 0.5}px`,
    "--spacing": `${Number((look.density * 0.0025).toFixed(5))}rem`,
    "--radius": `${look.radius}px`,
    "--sidebar-width": `${look.sidebar}px`,
    "--chat-content-max-width": `${look.column}px`,

    "--background": writeColor(grounds.background),
    "--sidebar": writeColor(grounds.sidebar),
    "--card": writeColor(grounds.card),
    "--popover": writeColor(grounds.popover),
    "--message-surface": writeColor(grounds.message),
    "--code-background": writeColor(grounds.code),
    "--foreground": writeColor(text),
    "--muted-foreground": writeColor(quiet),
    "--faint-foreground": writeColor(faint),
    "--accent": veil(mix.veils.accent),
    "--chosen": writeColor(accent, mix.chosen),
    "--muted": veil(mix.veils.muted),
    "--secondary": veil(mix.veils.secondary),
    "--input": veil(mix.veils.input),
    "--border": veil(palette.lines),
    "--edge": veil(palette.lines + mix.edge),
    "--field-line": veil(palette.lines + mix.field),
    "--app-scrollbar-thumb": veil(mix.veils.thumb),
    "--app-scrollbar-thumb-hover": veil(mix.veils.pressed),

    "--primary": palette.accent,
    "--primary-foreground": writeColor(onColor(accent)),
    "--link": palette.link,
    "--selection": writeColor(accent, mix.selection),
    ...Object.fromEntries(
      ROLES.flatMap((role) => [
        [`--${roles[role]}`, palette[role].mark],
        [`--${roles[role]}-foreground`, palette[role].words],
      ]),
    ),
    ...Object.fromEntries(CODE_COLORS.map((name) => [`--code-${name}`, palette.code[name]])),
    ...Object.fromEntries(TERMINAL_COLORS.map((name) => [`--terminal-${name}`, palette.terminal[name]])),
  };
}

/** How well something of a theme can be read, and how well it should be. */
export interface Reading {
  readonly ratio: number;
  readonly least: number;
}
export type Readings = Readonly<Record<string, Reading>>;

const worst = (color: Oklch, on: ReadonlyArray<Oklch>, least: number): Reading => ({
  ratio: Math.min(...on.map((ground) => contrast(color, ground))),
  least,
});

/** The worst that each color of a palette is read on the grounds it stands on, by its name in the theme. */
export function readingsOf(look: Look, mode: Mode): Readings {
  const palette = look[mode];
  const { grounds, text, quiet, faint } = mixed(palette, mode);
  const all = Object.values(grounds);
  const accent = colorOf(palette.accent);
  const code = [grounds.code, grounds.background];
  // What programs paint behind a text, and hardly ever write with.
  const isGround = (name: string) => (mode === "dark" ? name === "black" : name.endsWith("white"));
  return {
    text: worst(text, all, READABLE),
    quiet: worst(faint, all, READABLE),
    quieter: worst(quiet, all, READABLE),
    accent: worst(accent, all, VISIBLE),
    link: worst(colorOf(palette.link), all, READABLE),
    ...Object.fromEntries(
      ROLES.flatMap((role) => [
        [`${role}.mark`, worst(colorOf(palette[role].mark), all, VISIBLE)],
        [`${role}.words`, worst(colorOf(palette[role].words), all, READABLE)],
      ]),
    ),
    ...Object.fromEntries(
      CODE_COLORS.map((name) => [`code.${name}`, worst(colorOf(palette.code[name]), code, READABLE)]),
    ),
    ...Object.fromEntries(
      TERMINAL_COLORS.filter((name) => !isGround(name)).map((name) => [
        `terminal.${name}`,
        worst(colorOf(palette.terminal[name]), [grounds.background], READABLE),
      ]),
    ),
  };
}

/** The nearest to a color that can be read as words on all grounds of a palette, lighter by night and darker by day. */
export function wordsOf(written: string, look: Look, mode: Mode): string {
  const grounds = Object.values(mixed(look[mode], mode).grounds);
  const color = colorOf(written);
  const step = mode === "dark" ? 1 : -1;
  for (let lightness = color.lightness; lightness >= 0 && lightness <= 100; lightness += step) {
    const candidate = { ...color, lightness };
    // A little more than needed, as what is written is rounded.
    if (grounds.every((ground) => contrast(candidate, ground) >= READABLE + 0.05)) {
      return writeColor(candidate);
    }
  }
  return writeColor(mode === "dark" ? WHITE : BLACK);
}

/** One accent for both: as strong and of the same hue, but as light as marks have to be by day or by night. */
export function accentFor(written: string, mode: Mode): string {
  const color = colorOf(written);
  const [least, most] = mode === "dark" ? [55, 80] : [35, 55];
  return color.lightness >= least && color.lightness <= most
    ? written
    : writeColor({ ...color, lightness: Math.min(most, Math.max(least, color.lightness)) });
}

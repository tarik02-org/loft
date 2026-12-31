import * as Schema from "effect/Schema";

import { parseColor } from "./color.ts";

const Brand = Schema.brand("ThemeId");
export const BuiltInId = Schema.Literals(["loft", "ink", "harbor", "graphite", "midnight", "ember"]);
export type BuiltInId = typeof BuiltInId.Type;
/** Of one that a person made. The app makes it, so nobody waits for the server to wear a new one. */
export const OwnThemeId = Schema.String.check(Schema.isUUID()).pipe(Brand);
export type OwnThemeId = typeof OwnThemeId.Type;
export const ThemeId = Schema.Union([BuiltInId, Schema.String.check(Schema.isUUID())]).pipe(Brand);
export type ThemeId = typeof ThemeId.Type;

/** From, to, and the step of its slider. */
export type Range = readonly [least: number, most: number, step: number];
const within = ([minimum, maximum]: Range) => Schema.Finite.check(Schema.isBetween({ minimum, maximum }));

/** Sizes in pixels. */
export const SHAPE_RANGES = {
  /** That everything else goes by. */
  size: [12, 20, 0.5],
  weight: [400, 700, 10],
  message: [12, 20, 0.5],
  leading: [1.3, 2, 0.02],
  code: [10, 18, 0.5],
  /** Distances and heights of rows, in percent. */
  density: [75, 130, 1],
  column: [560, 1200, 10],
  sidebar: [220, 440, 1],
  radius: [0, 18, 1],
} as const satisfies Record<string, Range>;

const HUE: Range = [0, 360, 1];
/** Lightness is in percent, and that of what lies on the ground is how much it differs from that. */
export const PALETTE_RANGES = {
  light: {
    ground: [85, 100, 0.1],
    hue: HUE,
    tint: [0, 0.05, 0.001],
    sidebar: [-12, 6, 0.1],
    card: [-12, 6, 0.1],
    message: [-16, 6, 0.1],
    text: [0, 50, 0.5],
    quiet: [15, 70, 0.5],
    lines: [0, 30, 0.5],
  },
  dark: {
    ground: [0, 35, 0.1],
    hue: HUE,
    tint: [0, 0.05, 0.001],
    sidebar: [-10, 12, 0.1],
    card: [-6, 22, 0.1],
    message: [-6, 28, 0.1],
    text: [60, 100, 0.5],
    quiet: [40, 95, 0.5],
    lines: [0, 30, 0.5],
  },
} as const satisfies Record<string, Record<string, Range>>;
export type Mode = keyof typeof PALETTE_RANGES;

/** Only these two ways to write one, as they go into the page's styles. */
const ThemeColor = Schema.String.check(
  Schema.makeFilter(
    (written: string) => parseColor(written) !== undefined || "Expected a color as #1b6c3a or oklch(60% 0.11 165)",
  ),
);

const FONT_NAME = /^[\p{L}\d][\p{L}\d ._-]{0,63}$/u;
/** Letters, digits, spaces and `.`, `-`, `_`, so that it says nothing else in the page's styles. */
export const FontName = Schema.String.check(
  Schema.makeFilter((name: string) => FONT_NAME.test(name) || "Expected the name of a font, and nothing else"),
);

export const CODE_COLORS = [
  "keyword",
  "function",
  "type",
  "string",
  "constant",
  "variable",
  "parameter",
  "attribute",
  "special",
  "operator",
  "punctuation",
  "comment",
  "added",
  "changed",
  "deleted",
  "conflicting",
] as const;
export const TERMINAL_COLORS = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
  "bright-black",
  "bright-red",
  "bright-green",
  "bright-yellow",
  "bright-blue",
  "bright-magenta",
  "bright-cyan",
  "bright-white",
] as const;

/** For marks and grounds, and for words, which take more to be read. */
const Role = Schema.Struct({ mark: ThemeColor, words: ThemeColor });
export const ROLES = ["good", "warning", "danger", "info"] as const;

const colors = {
  accent: ThemeColor,
  /** Links, and names of what can be opened. */
  link: ThemeColor,
  good: Role,
  warning: Role,
  danger: Role,
  info: Role,
  code: Schema.Record(Schema.Literals(CODE_COLORS), ThemeColor),
  terminal: Schema.Record(Schema.Literals(TERMINAL_COLORS), ThemeColor),
};
const { light, dark } = PALETTE_RANGES;
export const Palette = {
  light: Schema.Struct({
    ground: within(light.ground),
    hue: within(light.hue),
    tint: within(light.tint),
    sidebar: within(light.sidebar),
    card: within(light.card),
    message: within(light.message),
    text: within(light.text),
    quiet: within(light.quiet),
    lines: within(light.lines),
    ...colors,
  }),
  dark: Schema.Struct({
    ground: within(dark.ground),
    hue: within(dark.hue),
    tint: within(dark.tint),
    sidebar: within(dark.sidebar),
    card: within(dark.card),
    message: within(dark.message),
    text: within(dark.text),
    quiet: within(dark.quiet),
    lines: within(dark.lines),
    ...colors,
  }),
};
export type Palette = typeof Palette.light.Type;

/** What a theme says: the same for day and night, and the colors of each. */
export const Look = Schema.Struct({
  font: FontName,
  mono: FontName,
  size: within(SHAPE_RANGES.size),
  weight: within(SHAPE_RANGES.weight),
  message: within(SHAPE_RANGES.message),
  leading: within(SHAPE_RANGES.leading),
  code: within(SHAPE_RANGES.code),
  density: within(SHAPE_RANGES.density),
  column: within(SHAPE_RANGES.column),
  sidebar: within(SHAPE_RANGES.sidebar),
  radius: within(SHAPE_RANGES.radius),
  light: Palette.light,
  dark: Palette.dark,
});
export type Look = typeof Look.Type;

export const LONGEST_THEME_NAME = 60;
export const ThemeName = Schema.NonEmptyString.check(Schema.isMaxLength(LONGEST_THEME_NAME));
const said = {
  name: ThemeName,
  /** The built-in one that it was made from, where its values go back to. */
  base: BuiltInId,
  look: Look,
};

/** One that a person made. */
export const Theme = Schema.Struct({ id: OwnThemeId, ...said });
export type Theme = typeof Theme.Type;

/** Whether several questions of an agent are there one at a time, or all below each other. */
export const QuestionLayout = Schema.Literals(["tabs", "list"]);
export type QuestionLayout = typeof QuestionLayout.Type;

/** What is on, on all devices of the person. */
export const Chosen = Schema.Struct({
  mode: Schema.Literals(["system", "light", "dark"]),
  light: ThemeId,
  dark: ThemeId,
  motion: Schema.Literals(["system", "on", "off"]),
  /** On which side windows, tabs and notices are closed. */
  closeButtons: Schema.Literals(["system", "left", "right"]),
  /** Whether a tab has that button in the place of its icon. Only where it is on the left. */
  closeOnIcon: Schema.Boolean,
  /** Whether tool calls are folded into one line, or have one each. */
  toolCalls: Schema.Literals(["folded", "each"]),
  thinking: Schema.Literals(["shown", "hidden"]),
  /** Whether an answer is there word by word, or once it is whole. */
  answers: Schema.Literals(["written", "whole"]),
  /** Where the line stands that says how long a turn took, and unfolds its work. */
  workLine: Schema.Literals(["above", "below", "hidden"]),
  /** How several questions of an agent are shown that says nothing of that. */
  questions: QuestionLayout,
  /** Whether answered questions are a message of the person, or a row such as those of work. */
  answeredQuestions: Schema.Literals(["message", "row"]),
});
export type Chosen = typeof Chosen.Type;
/** What of that is about threads. */
export type ThreadLook = Pick<
  Chosen,
  "toolCalls" | "thinking" | "answers" | "workLine" | "questions" | "answeredQuestions"
>;

/** All there is to the appearance. Each change makes the number larger, so that nobody takes an older one for news. */
export const Appearance = Schema.Struct({
  revision: Schema.Int,
  themes: Schema.Array(Theme),
  chosen: Chosen,
});
export type Appearance = typeof Appearance.Type;

/** All that was changed of it since it was saved last, done together and in this order. */
export const AppearanceChange = Schema.Struct({
  /** Makes them, or changes those with their IDs: the app names new ones, so that it can wear them before they are here. */
  save: Schema.Array(Theme),
  /** One that is not there is not put on: what is on stays there. */
  chosen: Schema.optionalKey(Chosen),
  /** Where one of them was on, there is the one that everybody has. */
  remove: Schema.Array(OwnThemeId),
});
export type AppearanceChange = typeof AppearanceChange.Type;

/** How the app is when nobody has said anything, and what a reset goes back to. */
export const USUAL: Chosen = {
  mode: "system",
  light: ThemeId.make("loft"),
  dark: ThemeId.make("loft"),
  motion: "system",
  closeButtons: "system",
  closeOnIcon: false,
  toolCalls: "folded",
  thinking: "shown",
  answers: "written",
  workLine: "above",
  questions: "tabs",
  answeredQuestions: "message",
};

/** A theme as a file, to give to somebody. */
export const ThemeFile = Schema.Struct({ loft: Schema.Literal("theme"), ...said });
export type ThemeFile = typeof ThemeFile.Type;

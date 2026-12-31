import * as Schema from "effect/Schema";

import { CODE_COLORS, Look, ROLES, TERMINAL_COLORS } from "../Theme.ts";

const all = (names: ReadonlyArray<string>, value: unknown) => Object.fromEntries(names.map((name) => [name, value]));
const colors = {
  accent: "#1b6c3a",
  link: "#0d5c91",
  ...all(ROLES, { mark: "#1b6c3a", words: "#0d5c91" }),
  code: all(CODE_COLORS, "#223131"),
  terminal: all(TERMINAL_COLORS, "#223131"),
};

/** One that a theme may have, for tests to change. Those that people see are the app's. */
export const LOOK = Schema.decodeUnknownSync(Look)({
  font: "Inter",
  mono: "JetBrains Mono",
  size: 15.5,
  weight: 500,
  message: 14.5,
  leading: 1.62,
  code: 13,
  density: 90,
  column: 800,
  sidebar: 279,
  radius: 2,
  light: {
    ground: 98.5,
    hue: 196,
    tint: 0.006,
    sidebar: -1.4,
    card: 1,
    message: -2.3,
    text: 20,
    quiet: 47,
    lines: 6,
    ...colors,
  },
  dark: {
    ground: 12,
    hue: 196,
    tint: 0.012,
    sidebar: 2,
    card: 2.8,
    message: 4.5,
    text: 94,
    quiet: 71,
    lines: 3.5,
    ...colors,
  },
});

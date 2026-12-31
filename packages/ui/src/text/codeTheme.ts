import type { Palette } from "@loft/domain/Theme";
import { registerCustomTheme } from "@pierre/diffs";
import type pierre from "@pierre/theme/pierre-dark";

// The grammar's words by what they are, in the colors that the page has for them: so they change with the page, and
// nothing is read through once more. By the dark theme of `@pierre/theme`, whose colors stand for what they mark.

const NAMES = { light: "loft-light", dark: "loft-dark" } as const;
/**
 * The editor knows no colors but such as `#ff678d`, and would draw what one writes in none at all. So it has those of the
 * theme, and `EDITOR_COLORS` puts the page's in their place.
 */
const EDITOR_NAMES = { light: "loft-editor-light", dark: "loft-editor-dark" } as const;
type Names = typeof NAMES | typeof EDITOR_NAMES;

type Role = keyof Palette["code"] | "foreground";

/** What each color of the theme marks, as `--code-` names it. */
const ROLES: Readonly<Record<string, Role>> = {
  "#fafafa": "foreground",
  // Punctuation and comments.
  "#636363": "punctuation",
  "#737373": "comment",
  // Keywords.
  "#ff678d": "keyword",
  "#08c0ef": "operator",
  // Names: of functions, types, attributes, parameters and all else.
  "#9d6afb": "function",
  "#69b1ff": "function",
  "#d568ea": "type",
  "#60d199": "attribute",
  "#a3a3a3": "parameter",
  "#ffa359": "variable",
  "#ff855e": "special",
  // Values.
  "#ffab16": "constant",
  "#ffd452": "constant",
  "#68cdf2": "constant",
  "#5ecc71": "string",
  "#64d1db": "string",
  "#61d5c0": "type",
};

const colorOf = (role: Role) => `var(--code-${role})`;

type Pierre = Promise<{ readonly default: typeof pierre }>;

/** The rules of the dark one tell more apart. What a diff takes for itself, such as for the numbers of lines, is its own. */
const make = (kind: keyof typeof NAMES, names: Names, base: () => Pierre) => () =>
  Promise.all([base(), import("@pierre/theme/pierre-dark")]).then(
    ([
      {
        default: { colors },
      },
      {
        default: { tokenColors },
      },
    ]) => ({
      name: names[kind],
      type: kind,
      colors: {
        ...colors,
        // What no rule is about.
        "editor.foreground": names === EDITOR_NAMES ? "#fafafa" : colorOf("foreground"),
        "gitDecoration.addedResourceForeground": colorOf("added"),
        "gitDecoration.untrackedResourceForeground": colorOf("added"),
        "gitDecoration.modifiedResourceForeground": colorOf("changed"),
        "gitDecoration.deletedResourceForeground": colorOf("deleted"),
        "gitDecoration.conflictingResourceForeground": colorOf("conflicting"),
      },
      tokenColors: tokenColors.map(({ scope = [], settings }) => {
        const { foreground = "", ...style } = settings;
        const role = names === EDITOR_NAMES ? undefined : ROLES[foreground.toLowerCase()];
        return { scope, settings: { ...style, foreground: role === undefined ? foreground : colorOf(role) } };
      }),
    }),
  );

for (const names of [NAMES, EDITOR_NAMES]) {
  registerCustomTheme(
    names.light,
    make("light", names, () => import("@pierre/theme/pierre-light")),
  );
  registerCustomTheme(
    names.dark,
    make("dark", names, () => import("@pierre/theme/pierre-dark")),
  );
}

export const CODE_THEMES = NAMES;
export const EDITOR_THEMES = EDITOR_NAMES;
export const EDITOR_COLORS = Object.entries(ROLES)
  .map(([color, role]) => `[style*="${color}" i] { color: ${colorOf(role)} !important; }`)
  .join("\n");

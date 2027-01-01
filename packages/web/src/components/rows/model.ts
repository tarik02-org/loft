import * as Schema from "effect/Schema";

export const LINES = ["top", "middle", "bottom"] as const;

export const LANES = [...LINES, "hidden"] as const;

export type Lane = (typeof LANES)[number];

export type Surface = "desktop" | "mobile";

const ITEMS = [
  "status",
  "title:truncate",
  "time",
  "outcome",
  "pullRequest",
  "environment:wide",
  "threads",
  "subagents",
  "model",
  "zone",
] as const;

const Item = Schema.Literals([...ITEMS, "title:wrap", "environment:compact", "spacer"]);

export type Token = typeof Item.Type;

export const itemId = (item: Token) =>
  item === "title:truncate" || item === "title:wrap"
    ? "title"
    : item === "environment:wide" || item === "environment:compact"
      ? "environment"
      : item;

const Line = Schema.Array(Item);

export const StoredLayout = Schema.Struct({
  top: Line,
  middle: Line,
  bottom: Line,
  hidden: Line,
  keep: Schema.optionalKey(Schema.Boolean),
});

export type Layout = Required<typeof StoredLayout.Type>;

export function normalize(layout: typeof StoredLayout.Type): Layout {
  const seen = new Set<string>();
  let spaces = 0;

  const take = (item: Token) => {
    if (item === "spacer") {
      return ++spaces <= 6;
    }

    const id = itemId(item);
    if (seen.has(id)) {
      return false;
    }

    seen.add(id);
    return true;
  };

  return {
    top: layout.top.filter(take),
    middle: layout.middle.filter(take),
    bottom: layout.bottom.filter(take),
    hidden: [...layout.hidden, ...ITEMS].filter(take),
    keep: layout.keep ?? false,
  };
}

const heading = ["status", "title:truncate", "spacer", "time"] as const;

export const PRESETS = {
  compact: normalize({
    top: ["status", "title:truncate", "spacer", "outcome", "time"],
    middle: [],
    bottom: [],
    hidden: [],
  }),

  balanced: normalize({
    top: heading,
    middle: ["outcome", "threads", "environment:wide", "model", "spacer", "pullRequest"],
    bottom: [],
    hidden: [],
  }),

  rich: normalize({
    top: ["status", "title:wrap", "spacer", "time"],
    middle: ["outcome", "threads", "subagents", "spacer", "pullRequest"],
    bottom: ["environment:wide", "model", "spacer", "zone"],
    hidden: [],
    keep: true,
  }),
};

export const DEFAULTS = { desktop: PRESETS.compact, mobile: PRESETS.balanced };

export function move(layout: Layout, from: Lane, index: number, to: Lane, position: number): Layout {
  const token = layout[from][index];
  if (token === undefined) {
    return layout;
  }

  const without = { ...layout, [from]: layout[from].toSpliced(index, 1) };
  return { ...without, [to]: without[to].toSpliced(position, 0, token) };
}

export const addSpacer = (layout: Layout, lane: Lane): Layout =>
  LANES.flatMap((key) => layout[key]).filter((item) => item === "spacer").length >= 6
    ? layout
    : { ...layout, [lane]: [...layout[lane], "spacer"] };

export const removeSpacer = (layout: Layout, lane: Lane, index: number): Layout =>
  layout[lane][index] === "spacer" ? { ...layout, [lane]: layout[lane].toSpliced(index, 1) } : layout;

export function changeForm(layout: Layout, token: Token): Layout {
  for (const lane of LANES) {
    const index = layout[lane].findIndex((item) => itemId(item) === itemId(token));
    if (index !== -1) {
      return { ...layout, [lane]: layout[lane].with(index, token) };
    }
  }

  return layout;
}

import { PanelArea } from "@loft/domain/Panels";
import { Arranged } from "@loft/domain/Project";
import type { Layout } from "@loft/domain/Project";
import * as Schema from "effect/Schema";

// What is kept of an arrangement, beside what the library of the tabs keeps itself. One from before there was this has
// nothing of it, and one that cannot be read counts as such.

const Size = Schema.Struct({ width: Schema.Finite, height: Schema.Finite });

const Kept = Schema.Struct({
  /** The groups that the person has moved kinds of tabs to. */
  homes: Schema.Record(Schema.String, Schema.String),
  /** What groups with tabs of several areas are for. */
  areas: Schema.Record(Schema.String, PanelArea),
  previews: Schema.Array(Schema.String),
  /** Tabs that an agent has opened, and nobody has looked at. */
  marked: Schema.Array(Schema.String),
  /** Those of them that are not where they belong, as that would have taken room. */
  waiting: Schema.Array(Schema.String),
  /** The tab that was over all others. */
  maximized: Schema.NullOr(Schema.String),
  /** Whether the person has hidden the side. */
  isSideHidden: Schema.Boolean,
  /** The same of the bottom. Without it one from before would lose all else that is kept. */
  isBottomHidden: Schema.optional(Schema.Boolean),
  /** Kinds that would come up maximized, but the person has restored one or put it elsewhere. */
  restored: Schema.Array(Schema.String),
  /** Tabs, the one that the person was in last before the others. */
  visited: Schema.Array(Schema.String),
  sizes: Schema.NullOr(Schema.Struct({ ...Size.fields, groups: Schema.Record(Schema.String, Size) })),
  /** How long the person has made the group of an area. */
  last: Schema.Struct({ side: Schema.NullOr(Schema.Finite), bottom: Schema.NullOr(Schema.Finite) }),
});
export type Kept = typeof Kept.Type;

export const NOTHING_KEPT: Kept = {
  homes: {},
  areas: {},
  previews: [],
  marked: [],
  waiting: [],
  maximized: null,
  isSideHidden: false,
  restored: [],
  visited: [],
  sizes: null,
  last: { side: null, bottom: null },
};

const OURS = "loft";
const isObject = Schema.is(Schema.Record(Schema.String, Schema.Json));
const isKept = Schema.is(Kept);
const decodeArranged = Schema.decodeUnknownSync(Arranged);

/** Parts a layout into the library's own and ours. */
export function partsOf(layout: Layout): { readonly drawn: Layout; readonly kept: Kept } {
  if (!isObject(layout)) {
    return { drawn: layout, kept: NOTHING_KEPT };
  }
  const kept = layout[OURS];
  return {
    drawn: Object.fromEntries(Object.entries(layout).filter(([key]) => key !== OURS)),
    kept: isKept(kept) ? kept : NOTHING_KEPT,
  };
}

export const layoutOf = (drawn: { readonly panels: object }, kept: Kept): Arranged =>
  // As it is sent: without what is `undefined` there.
  decodeArranged(JSON.parse(JSON.stringify({ ...drawn, [OURS]: kept })));

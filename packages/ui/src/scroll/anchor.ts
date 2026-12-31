import * as Schema from "effect/Schema";

// Where something is scrolled to, said by what is in sight and not in pixels: what is above may have grown, shrunk or
// not be loaded yet, and lines break elsewhere in a window of another width.

/** A block in a row, such as a paragraph of a long message, by its number. */
const Block = {
  part: Schema.NullOr(Schema.Int),
  /** From the top edge of what is in sight to its top; negative when it begins above. */
  offset: Schema.Finite,
  height: Schema.Finite,
  width: Schema.Finite,
};

export const Anchor = Schema.Union([
  /** At the end, wherever that is by now. */
  Schema.TaggedStruct("End", {}),
  Schema.TaggedStruct("Row", {
    id: Schema.String,
    ...Block,
    /** The rows around it, the nearest first, for when it is gone. */
    after: Schema.Array(Schema.String),
    before: Schema.Array(Schema.String),
    /** How many rows were before it, for when those are gone too. */
    index: Schema.Int,
  }),
]);
export type Anchor = typeof Anchor.Type;
export type RowAnchor = Extract<Anchor, { readonly _tag: "Row" }>;
export const END: Anchor = { _tag: "End" };

/** Where something is, from the top of all that can be scrolled. */
export interface Place {
  readonly top: number;
  readonly height: number;
}

/** What is scrolled, from top to bottom. Each is measured only when it is asked for. */
export interface Rows {
  readonly count: number;
  readonly width: number;
  readonly idAt: (index: number) => string;
  readonly indexOf: (id: string) => number | undefined;
  readonly placeAt: (index: number) => Place | undefined;
  /** The row itself, where its end is followed. */
  readonly elementAt?: (index: number) => Element | undefined;
  /** The blocks of a row, if it has any that can be told apart. */
  readonly partsAt?: (index: number) => ReadonlyArray<() => Place>;
}

/** How many rows to remember on each side. */
const AROUND = 8;

/** The last one that begins at `top` or before, by halving: only a few are measured. */
function lastBefore(count: number, topAt: (index: number) => number, top: number): number {
  let [low, high] = [0, count];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (topAt(middle) <= top) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low - 1;
}

const placeIn = (rows: Rows, index: number): Place => rows.placeAt(index) ?? { top: 0, height: 0 };

/** The first row in sight when it is scrolled to `scrollTop`, or the one at `line` below that; nothing without rows. */
export function anchorAt(rows: Rows, scrollTop: number, line = scrollTop): RowAnchor | undefined {
  if (rows.count === 0) {
    return undefined;
  }
  const last = lastBefore(rows.count, (index) => placeIn(rows, index).top, line);
  const covers = last >= 0 && placeIn(rows, last).top + placeIn(rows, last).height > line;
  // Between two rows it is the next one, and below all of them the last.
  const index = covers ? last : Math.min(last + 1, rows.count - 1);
  const parts = covers ? (rows.partsAt?.(index) ?? []) : [];
  const part = lastBefore(parts.length, (number) => parts[number]?.().top ?? 0, line);
  const block = parts[part]?.();
  const { top, height } = block ?? placeIn(rows, index);
  const around = Array.from({ length: AROUND }, (_, distance) => distance + 1);
  return {
    _tag: "Row",
    id: rows.idAt(index),
    part: block === undefined ? null : part,
    offset: top - scrollTop,
    height,
    width: rows.width,
    after: around.filter((distance) => index + distance < rows.count).map((distance) => rows.idAt(index + distance)),
    before: around.filter((distance) => index - distance >= 0).map((distance) => rows.idAt(index - distance)),
    index,
  };
}

/** How far to scroll so that the anchor is where it was, or the nearest there is; nothing without rows. */
export function scrollTopOf(anchor: RowAnchor, rows: Rows): number | undefined {
  if (rows.count === 0) {
    return undefined;
  }
  const index = rows.indexOf(anchor.id);
  if (index !== undefined) {
    const parts = anchor.part === null ? [] : (rows.partsAt?.(index) ?? []);
    const { top, height } = parts[Math.min(anchor.part ?? 0, parts.length - 1)]?.() ?? placeIn(rows, index);
    // Its lines break elsewhere in another width, and as far into it is as many lines. In the same width what has
    // grown is its end, or something in it that is not loaded yet.
    const scale = rows.width === anchor.width || anchor.height === 0 || anchor.offset > 0 ? 1 : height / anchor.height;
    return top - anchor.offset * scale;
  }
  // What is next to one that is gone comes to where that began.
  const above = Math.max(0, anchor.offset);
  for (let distance = 0; distance < Math.max(anchor.after.length, anchor.before.length); distance += 1) {
    const next = rows.indexOf(anchor.after[distance] ?? "");
    if (next !== undefined) {
      return placeIn(rows, next).top - above;
    }
    const previous = rows.indexOf(anchor.before[distance] ?? "");
    if (previous !== undefined) {
      const { top, height } = placeIn(rows, previous);
      return top + height - above;
    }
  }
  return placeIn(rows, Math.min(anchor.index, rows.count - 1)).top - above;
}

/** Whether two say the same, as far as a person sees it. */
export const isSameAnchor = (one: Anchor | undefined, other: Anchor | undefined): boolean =>
  one?._tag === "Row" && other?._tag === "Row"
    ? one.id === other.id &&
      one.part === other.part &&
      one.width === other.width &&
      Math.abs(one.offset - other.offset) < 1
    : one?._tag === other?._tag;

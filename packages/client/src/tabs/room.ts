import type { Area } from "#/tabs/placement.ts";

// How much room each group has, and which are in sight. The sizes are remembered as they were when all had room, so a
// narrow window, or a phone with the same arrangement, takes nothing from a wide one.

interface Size {
  readonly width: number;
  readonly height: number;
}

interface GridGroup {
  readonly id: string;
  readonly area: Area;
}
/** Groups beside each other in a row, or below each other in a column. */
interface GridSplit {
  readonly axis: "row" | "column";
  readonly children: ReadonlyArray<Grid>;
}
export type Grid = GridGroup | GridSplit;

/** The whole, and what each group has of it. */
export interface Sizes extends Size {
  readonly groups: Readonly<Record<string, Size>>;
}

/** Below these no group is pushed, by nobody. A conversation can still be read and written in. */
export const LEAST: Readonly<Record<Area, Size>> = {
  main: { width: 420, height: 240 },
  side: { width: 360, height: 160 },
  bottom: { width: 240, height: 140 },
};

const BOTTOM_HEIGHT = 320;
/** As if it were so wide, where an arrangement is made in a window that has no room for two beside each other. */
const ROOMY = 1200;

const lengthOn = (axis: GridSplit["axis"]) => (axis === "row" ? "width" : "height");
const sum = (numbers: ReadonlyArray<number>) => numbers.reduce((all, one) => all + one, 0);

export const groupsIn = (grid: Grid): ReadonlyArray<GridGroup> =>
  "id" in grid ? [grid] : grid.children.flatMap(groupsIn);

/** Without what is not shown; nothing if nothing is left. */
function only(grid: Grid, shown: ReadonlySet<string>): Grid | undefined {
  if ("id" in grid) {
    return shown.has(grid.id) ? grid : undefined;
  }
  const children = grid.children.flatMap((child) => only(child, shown) ?? []);
  return children.length === 0 ? undefined : { axis: grid.axis, children };
}

/** What they need at least. Alone, none needs more than there is: a phone is narrower than that. */
function leastOf(grid: Grid, room?: Size): Size {
  if ("id" in grid) {
    const { width, height } = LEAST[grid.area];
    return { width: Math.min(width, room?.width ?? width), height: Math.min(height, room?.height ?? height) };
  }
  const all = grid.children.map((child) => leastOf(child, room));
  const widths = all.map(({ width }) => width);
  const heights = all.map(({ height }) => height);
  return grid.axis === "row"
    ? { width: sum(widths), height: Math.max(...heights) }
    : { width: Math.max(...widths), height: sum(heights) };
}

const NONE: ReadonlySet<string> = new Set();

/**
 * The groups that are in sight: the one the person is in, the conversation beside it, and then as many others as there
 * is room for. Where not even the conversation has room, the one covers all.
 */
export function inSight(
  grid: Grid,
  room: Size,
  {
    active,
    recent,
    away = NONE,
    isNarrow = false,
  }: {
    readonly active: string | undefined;
    readonly recent: ReadonlyArray<string>;
    /** Those that the person has hidden. */
    readonly away?: ReadonlySet<string>;
    /** Whether one covers the others whatever the room. */
    readonly isNarrow?: boolean;
  },
): ReadonlySet<string> {
  const all = groupsIn(grid).filter(({ id }) => !away.has(id));
  const rankOf = ({ id }: GridGroup) => (recent.includes(id) ? recent.indexOf(id) : recent.length);
  const order = all.toSorted((one, other) => rankOf(one) - rankOf(other));
  const conversation = order.find(({ area }) => area === "main");
  const first = order.find(({ id }) => id === active) ?? conversation ?? order[0];
  if (first === undefined) {
    return new Set();
  }
  if (isNarrow) {
    return new Set([first.id]);
  }
  const fits = (ids: ReadonlySet<string>) => {
    const shown = only(grid, ids);
    const least = shown === undefined ? { width: 0, height: 0 } : leastOf(shown, room);
    return least.width <= room.width && least.height <= room.height;
  };
  let shown: ReadonlySet<string> = new Set([first.id]);
  if (conversation !== undefined && conversation !== first) {
    shown = new Set([first.id, conversation.id]);
    if (!fits(shown)) {
      return new Set([first.id]);
    }
  }
  for (const { id } of order) {
    const more = new Set([...shown, id]);
    if (fits(more)) {
      shown = more;
    }
  }
  return shown;
}

/** The group that is at the upper right, of those in sight: its strip has the buttons for the whole. */
export function cornerOf(grid: Grid, shown: ReadonlySet<string>): string | undefined {
  if ("id" in grid) {
    return shown.has(grid.id) ? grid.id : undefined;
  }
  const found = grid.children.flatMap((child) => cornerOf(child, shown) ?? []);
  return grid.axis === "row" ? found.at(-1) : found[0];
}

interface Part {
  readonly length: number;
  readonly least: number;
  readonly isMain: boolean;
}

const as = (length: number, { least, isMain }: Part): Part => ({ length, least, isMain });

/** Takes from some of them, each by how much it has to give. */
function take(parts: ReadonlyArray<Part>, amount: number, gives: (part: Part) => boolean): ReadonlyArray<Part> {
  const slackOf = (part: Part) => (gives(part) ? Math.max(0, part.length - part.least) : 0);
  const slack = sum(parts.map(slackOf));
  const taken = Math.min(amount, slack);
  return slack === 0 ? parts : parts.map((part) => as(part.length - (taken * slackOf(part)) / slack, part));
}

/** The side gives way first, and the conversation last. */
function shrink(parts: ReadonlyArray<Part>, to: number): ReadonlyArray<Part> {
  const over = (now: ReadonlyArray<Part>) => Math.max(0, sum(now.map(({ length }) => length)) - to);
  const first = take(parts, over(parts), ({ isMain }) => !isMain);
  return take(first, over(first), ({ isMain }) => isMain);
}

const grow = (parts: ReadonlyArray<Part>, to: number): ReadonlyArray<Part> => {
  const all = sum(parts.map(({ length }) => length));
  return parts.map((part) => as(all === 0 ? to / parts.length : (part.length * to) / all, part));
};

/** Shares `room` among them, who shared `was` before. */
function share(parts: ReadonlyArray<Part>, was: number, room: number): ReadonlyArray<number> {
  const all = sum(parts.map(({ length }) => length));
  const mains = parts.filter(({ isMain }) => isMain).length;
  // Room that a group has left, or that a hidden one does not need, is the conversation's.
  const filled =
    all > was
      ? shrink(parts, was)
      : mains === 0
        ? grow(parts, was)
        : parts.map((part) => (part.isMain ? as(part.length + (was - all) / mains, part) : part));
  const scaled = room < was ? shrink(filled, room) : grow(filled, room);
  const raised = scaled.map((part) => as(Math.max(part.length, part.least), part));
  const lengths = shrink(raised, room).map(({ length }) => Math.round(length));
  return lengths.map((length, index) => (index === lengths.length - 1 ? room - sum(lengths.slice(0, -1)) : length));
}

/** How long something is as it is remembered. */
const extentOf = (node: Grid, { groups }: Pick<Sizes, "groups">, on: "width" | "height"): number =>
  "id" in node
    ? (groups[node.id]?.[on] ?? LEAST[node.area][on])
    : (lengthOn(node.axis) === on ? sum : (all: ReadonlyArray<number>) => Math.max(...all))(
        node.children.map((child) => extentOf(child, { groups }, on)),
      );

const partOf = (child: Grid, length: number, on: "width" | "height"): Part => ({
  length,
  least: leastOf(child)[on],
  isMain: groupsIn(child).some(({ area }) => area === "main"),
});

/**
 * The sizes as they are once all are in sight again, where those in sight have been measured with the room of the
 * others. It takes back what `share` gives, so that who drags a border while the side is hidden finds the side as it was.
 */
export function withHidden(grid: Grid, sizes: Sizes, shown: ReadonlySet<string>): Sizes {
  const groups: Record<string, Size> = { ...sizes.groups };
  const lay = (node: Grid, now: Size) => {
    if ("id" in node) {
      groups[node.id] = now;
      return;
    }
    const on = lengthOn(node.axis);
    const gone = sum(
      node.children.filter((child) => only(child, shown) === undefined).map((child) => extentOf(child, sizes, on)),
    );
    const left = node.children.flatMap((child) => {
      const visible = only(child, shown);
      return visible === undefined ? [] : [{ child, part: partOf(child, extentOf(visible, sizes, on), on) }];
    });
    const mains = left.filter(({ part }) => part.isMain).length;
    const parts = left.map(({ part }) =>
      part.isMain ? as(Math.max(part.length - gone / mains, part.least), part) : part,
    );
    const room = Math.max(now[on] - gone, 0);
    const lengths = mains === 0 ? grow(parts, room) : shrink(parts, room);
    for (const [index, { child }] of left.entries()) {
      lay(child, { ...now, [on]: lengths[index]?.length ?? 0 });
    }
  };
  lay(grid, { width: sizes.width, height: sizes.height });
  return { ...sizes, groups };
}

/** What the groups in sight have in a room of another size than that which was remembered. */
export function fitted(
  grid: Grid,
  sizes: Sizes,
  room: Size,
  shown: ReadonlySet<string>,
): Readonly<Record<string, Size>> {
  const fit: Record<string, Size> = {};
  const lay = (node: Grid, was: Size, now: Size) => {
    if ("id" in node) {
      fit[node.id] = now;
      return;
    }
    const on = lengthOn(node.axis);
    const parts = node.children.map((child) => partOf(child, extentOf(child, sizes, on), on));
    const lengths = share(parts, was[on], now[on]);
    for (const [index, child] of node.children.entries()) {
      lay(child, { ...was, [on]: extentOf(child, sizes, on) }, { ...now, [on]: lengths[index] ?? 0 });
    }
  };
  const visible = only(grid, shown);
  if (visible !== undefined) {
    lay(visible, sizes, room);
  }
  return fit;
}

/** The sizes once a group is made at an edge, or beside another one that shares its room with it. */
export function withGroup(
  given: Sizes,
  id: string,
  {
    area,
    beside,
    axis,
    last,
  }: {
    readonly area: Area;
    /** The one that gives it half of its room. */
    readonly beside: string | undefined;
    readonly axis: GridSplit["axis"];
    /** How long the person has made one of its area before. */
    readonly last: number | undefined;
  },
): Sizes {
  const on = lengthOn(axis);
  const isNarrow = axis === "row" && given.width < LEAST.main.width + LEAST.side.width;
  const factor = isNarrow ? ROOMY / given.width : 1;
  const sizes: Sizes = {
    ...given,
    width: given.width * factor,
    groups: Object.fromEntries(
      Object.entries(given.groups).map(([key, size]) => [key, { ...size, width: size.width * factor }]),
    ),
  };
  const next = beside === undefined ? undefined : sizes.groups[beside];
  const isEmpty = Object.keys(sizes.groups).length === 0;
  if (isEmpty) {
    return { ...sizes, groups: { [id]: { width: sizes.width, height: sizes.height } } };
  }
  if (next !== undefined && beside !== undefined) {
    // Terminals have a height of their own, whatever is above them.
    const low = Math.max(LEAST.bottom.height, Math.min(last ?? BOTTOM_HEIGHT, next.height - LEAST.main.height));
    const own = axis === "row" || area === "side" ? next[on] / 2 : area === "bottom" ? low : next.height - low;
    return {
      ...sizes,
      groups: { ...sizes.groups, [beside]: { ...next, [on]: next[on] - own }, [id]: { ...next, [on]: own } },
    };
  }
  const all = sizes[on];
  const side = Math.max(LEAST.side[on], Math.min(last ?? all / 2, all - LEAST.main[on]));
  // A conversation that comes beside what is there leaves it the room of a side.
  const own = area === "main" ? all - side : side;
  return {
    ...sizes,
    groups: {
      ...Object.fromEntries(
        Object.entries(sizes.groups).map(([key, size]) => [key, { ...size, [on]: Math.min(size[on], all - own) }]),
      ),
      [id]: { width: sizes.width, height: sizes.height, [on]: own },
    },
  };
}

/** The sizes once a group is gone. `before` is how they were before it came, if that is known. */
export function withoutGroup(sizes: Sizes, id: string, before: Sizes | undefined): Sizes {
  const { [id]: _gone, ...groups } = sizes.groups;
  const left = Object.keys(groups);
  const isTheSame =
    before !== undefined &&
    Object.keys(before.groups).length === left.length &&
    left.every((key) => before.groups[key] !== undefined);
  return isTheSame ? before : { ...sizes, groups };
}

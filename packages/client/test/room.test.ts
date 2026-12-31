import { describe, expect, it } from "vite-plus/test";

import { cornerOf, fitted, groupsIn, inSight, LEAST, withGroup, withHidden, withoutGroup } from "#/tabs/room.ts";
import type { Grid, Sizes } from "#/tabs/room.ts";

const main: Grid = { id: "main", area: "main" };
const side: Grid = { id: "side", area: "side" };
const other: Grid = { id: "other", area: "side" };
const low: Grid = { id: "low", area: "bottom" };
const row = (...children: ReadonlyArray<Grid>): Grid => ({ axis: "row", children });
const column = (...children: ReadonlyArray<Grid>): Grid => ({ axis: "column", children });
const alone = (width: number, height = 900): Sizes => ({ width, height, groups: { main: { width, height } } });
const all = (grid: Grid) => new Set(groupsIn(grid).map(({ id }) => id));
const beside = (width: number, last?: number) =>
  withGroup(alone(width), "side", { area: "side", beside: undefined, axis: "row", last });
const widths = (grid: Grid, sizes: Sizes, width: number, shown = all(grid)) =>
  Object.fromEntries(
    Object.entries(fitted(grid, sizes, { width, height: 900 }, shown)).map(([id, size]) => [id, size.width]),
  );

const seen = (grid: Grid, width: number, active: string, height = 900) =>
  [...inSight(grid, { width, height }, { active, recent: [active, "main"] })].toSorted();

describe("what is in sight", () => {
  it("is all, where all have room", () => {
    expect(seen(row(main, side), LEAST.main.width + LEAST.side.width, "side")).toEqual(["main", "side"]);
  });

  it("is what the person is in, over the conversation, where there is no room for both", () => {
    expect(seen(row(main, side), 700, "side")).toEqual(["side"]);
    expect(seen(row(main, side), 700, "main")).toEqual(["main"]);
  });

  it("is the conversation before any third one", () => {
    expect(seen(row(main, side, other), 900, "other")).toEqual(["main", "other"]);
  });

  it("is a terminal below the conversation on a phone too, but not one beside what covers it", () => {
    const grid = row(column(main, low), side);
    expect(seen(grid, 345, "main")).toEqual(["low", "main"]);
    expect(seen(grid, 345, "low")).toEqual(["low", "main"]);
    expect(seen(grid, 700, "side")).toEqual(["side"]);
    expect(seen(grid, 420, "low", 300)).toEqual(["low"]);
  });

  it("is the one that the person is in, and nothing else, where a page has one at a time", () => {
    const grid = row(column(main, low), side);
    const at = (active: string) => [
      ...inSight(grid, { width: 390, height: 800 }, { active, recent: [active, "main"], isNarrow: true }),
    ];
    expect([at("main"), at("low"), at("side")]).toEqual([["main"], ["low"], ["side"]]);
  });

  it("is one also where not even that has its room", () => {
    expect(seen(row(main, side), 345, "main")).toEqual(["main"]);
  });
});

describe("a side that the person has hidden", () => {
  const grid = row(column(main, low), side);
  const away = new Set(["side"]);

  it("stays out of sight, however much room there is", () => {
    const shown = inSight(grid, { width: 1600, height: 900 }, { active: "main", recent: ["side"], away });
    expect([...shown].toSorted()).toEqual(["low", "main"]);
  });

  it("is as wide as it was, also if a border was dragged meanwhile", () => {
    const measured: Sizes = {
      width: 1600,
      height: 900,
      groups: {
        main: { width: 1600, height: 500 },
        low: { width: 1600, height: 400 },
        side: { width: 500, height: 900 },
      },
    };
    const sizes = withHidden(grid, measured, new Set(["main", "low"]));
    expect(fitted(grid, sizes, { width: 1600, height: 900 }, all(grid))).toEqual({
      main: { width: 1100, height: 500 },
      low: { width: 1100, height: 400 },
      side: { width: 500, height: 900 },
    });
  });

  it("changes nothing for two conversations beside each other, while it is hidden", () => {
    const two = row(main, { id: "second", area: "main" }, side);
    const measured: Sizes = {
      width: 1600,
      height: 900,
      groups: {
        main: { width: 1000, height: 900 },
        second: { width: 600, height: 900 },
        side: { width: 300, height: 900 },
      },
    };
    const shown = new Set(["main", "second"]);
    expect(widths(two, withHidden(two, measured, shown), 1600, shown)).toEqual({ main: 1000, second: 600 });
  });
});

it("finds the group at the upper right, of those in sight", () => {
  const second: Grid = { id: "second", area: "main" };
  const grid = row(column(main, low), column(second, { id: "third", area: "main" }), side);
  expect(cornerOf(grid, all(grid))).toBe("side");
  expect(cornerOf(grid, new Set(["main", "low", "second", "third"]))).toBe("second");
  expect(cornerOf(grid, new Set(["main", "low"]))).toBe("main");
  expect(cornerOf(grid, new Set(["low"]))).toBe("low");
  expect(cornerOf(grid, new Set())).toBeUndefined();
  const above: Grid = { id: "above", area: "side" };
  expect(cornerOf(row(main, column(above, side)), new Set(["main", "above", "side"]))).toBe("above");
});

describe("how wide they are", () => {
  it("shares a wide window evenly, and never pushes the conversation below its least width", () => {
    expect(widths(row(main, side), beside(1250), 1250)).toEqual({ main: 625, side: 625 });
    expect(widths(row(main, side), beside(820), 820)).toEqual({ main: 420, side: 400 });
  });

  it("gives a side the width that it had last", () => {
    expect(widths(row(main, side), beside(1250, 500), 1250)).toEqual({ main: 750, side: 500 });
  });

  it("takes from the side first when the window gets narrower, and gives it back", () => {
    const sizes = beside(1250);
    expect(widths(row(main, side), sizes, 1050)).toEqual({ main: 625, side: 425 });
    expect(widths(row(main, side), sizes, 900)).toEqual({ main: 540, side: 360 });
    expect(widths(row(main, side), sizes, 1250)).toEqual({ main: 625, side: 625 });
    expect(widths(row(main, side), sizes, 2500)).toEqual({ main: 1250, side: 1250 });
  });

  it("mends an arrangement in which a conversation was squeezed", () => {
    const squeezed: Sizes = {
      width: 1250,
      height: 900,
      groups: {
        main: { width: 225, height: 900 },
        side: { width: 900, height: 900 },
        other: { width: 125, height: 900 },
      },
    };
    const now = widths(row(main, side, other), squeezed, 1250);
    expect(now["main"]).toBeGreaterThanOrEqual(LEAST.main.width);
    expect(now["other"]).toBeGreaterThanOrEqual(LEAST.side.width);
    expect(Object.values(now).reduce((one, two) => one + two, 0)).toBe(1250);
  });

  it("gives the room of what is hidden to the conversation", () => {
    expect(widths(row(main, side), beside(1250), 700, new Set(["main"]))).toEqual({ main: 700 });
    expect(widths(row(main, side), beside(1250), 390, new Set(["side"]))).toEqual({ side: 390 });
  });

  it("does not take the size of a phone for that of a wide window", () => {
    expect(widths(row(main, side), beside(390), 1250)).toEqual({ main: 625, side: 625 });
  });

  it("puts a terminal below the conversation, and leaves the side its height", () => {
    const sizes = withGroup(beside(1250), "low", { area: "bottom", beside: "main", axis: "column", last: undefined });
    const grid = row(column(main, low), side);
    expect(fitted(grid, sizes, { width: 1250, height: 900 }, all(grid))).toEqual({
      main: { width: 625, height: 580 },
      low: { width: 625, height: 320 },
      side: { width: 625, height: 900 },
    });
    // The conversation keeps its height first here too.
    expect(fitted(grid, sizes, { width: 1250, height: 760 }, all(grid))["low"]?.height).toBe(180);
  });
});

describe("once a group has closed", () => {
  it("has the others as they were before it", () => {
    const before = beside(1600, 700);
    const three = withGroup(before, "other", { area: "side", beside: "side", axis: "row", last: undefined });
    // Half of 700 is less than a side needs, so the conversation gives the rest.
    expect(widths(row(main, side, other), three, 1600)).toEqual({ main: 880, side: 360, other: 360 });
    expect(widths(row(main, side), withoutGroup(three, "other", before), 1600)).toEqual({ main: 900, side: 700 });
  });

  it("gives its room to the conversation, if it is not known how they were", () => {
    const three: Sizes = {
      width: 1600,
      height: 900,
      groups: {
        main: { width: 600, height: 900 },
        side: { width: 500, height: 900 },
        other: { width: 500, height: 900 },
      },
    };
    expect(widths(row(main, side), withoutGroup(three, "other", undefined), 1600)).toEqual({ main: 1100, side: 500 });
  });
});

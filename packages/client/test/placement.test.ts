import type { TabKind } from "@loft/plugin/client/Tab";
import { describe, expect, it } from "vite-plus/test";

import { CONVERSATION, TERMINAL as SHELLS, areaOf, coverAfter, placeOf, tidied } from "#/tabs/placement.ts";
import type { Area, Arrangement, Group, Offer, Press } from "#/tabs/placement.ts";

const kind = (name: string, area: Area, isLookedAt = false): TabKind => ({
  name,
  area,
  isLookedAt,
  isMaximized: false,
  isOffered: false,
});
const THREAD = kind(CONVERSATION, "main");
const FILE = kind("file", "main", true);
const FILES = kind("files", "side");
const CONTEXT = kind("context", "side", true);
const PULL = kind("coding/item", "side", true);
const BROWSER = kind("aperture/browser", "side");
const CHANGES = kind("changes", "main");
const TERMINAL = kind(SHELLS, "bottom");

const tab = (id: string, of: TabKind) => ({ id, kind: of });
const group = (id: string, area: Area, tabs: Group["tabs"], isDocked = true): Group => ({ id, area, tabs, isDocked });
const MAIN = group("main", "main", [tab("one", THREAD), tab("two", THREAD)]);
const SIDE = group("side", "side", [tab("files", FILES)]);
const arrangement = (groups: ReadonlyArray<Group>, more: Partial<Arrangement> = {}): Arrangement => ({
  groups,
  recent: groups.map(({ id }) => id),
  homes: {},
  previews: new Set(),
  ...more,
});
const open = (
  groups: ReadonlyArray<Group>,
  id: string,
  of: TabKind,
  press: Press | Offer = "look",
  more?: Partial<Arrangement>,
) => placeOf(arrangement(groups, more), { id, kind: of, press });

describe("where a tab opens", () => {
  it("brings what is open already to the front, where it is", () => {
    const moved = group("other", "side", [tab("files", FILES)]);
    expect(open([MAIN, group("side", "side", [tab("context", CONTEXT)]), moved], "files", FILES)).toMatchObject({
      at: undefined,
      isInFront: true,
    });
  });

  it("goes into the group of its area, however different what is there", () => {
    for (const [id, of] of [
      ["context", CONTEXT],
      ["page", BROWSER],
      ["pull", PULL],
    ] as const) {
      expect(open([MAIN, SIDE], id, of).at).toEqual({ group: "side", index: 1 });
    }
    expect(open([MAIN, SIDE], "three", THREAD).at).toEqual({ group: "main", index: 2 });
    expect(open([MAIN, SIDE], "file", FILE).at).toEqual({ group: "main", index: 2 });
  });

  it("makes a group where there is none of the area", () => {
    expect(open([MAIN], "files", FILES).at).toEqual({ beside: undefined, direction: "right" });
    expect(open([MAIN, SIDE], "shell", TERMINAL).at).toEqual({ beside: "main", direction: "below" });
    expect(open([SIDE], "one", THREAD).at).toEqual({ beside: undefined, direction: "left" });
    expect(open([group("low", "bottom", [tab("shell", TERMINAL)])], "one", THREAD).at).toEqual({
      beside: "low",
      direction: "above",
    });
  });

  it("goes where the person has moved its kind to, as long as that is there", () => {
    const other = group("other", "side", [tab("context", CONTEXT)]);
    const homes = { [BROWSER.name]: "other" };
    expect(open([MAIN, SIDE, other], "page", BROWSER, "look", { homes }).at).toMatchObject({ group: "other" });
    expect(open([MAIN, SIDE], "page", BROWSER, "look", { homes }).at).toMatchObject({ group: "side" });
    // Also into another area.
    expect(open([MAIN, SIDE], "files 2", FILES, "look", { homes: { files: "main" } }).at).toMatchObject({
      group: "main",
    });
  });

  it("opens threads where the person was in one last, and not where one was moved", () => {
    const other = group("other", "main", [tab("three", THREAD)]);
    const homes = { [CONVERSATION]: "other" };
    expect(open([MAIN, other], "four", THREAD, "look", { homes, recent: ["main", "other"] }).at).toMatchObject({
      group: "main",
    });
    expect(open([MAIN, other], "four", THREAD, "look", { homes, recent: ["other", "main"] }).at).toMatchObject({
      group: "other",
    });
  });

  it("goes to its like where there are several groups, and else where the person was last", () => {
    const other = group("other", "side", [tab("pull 1", PULL)]);
    const groups = [MAIN, SIDE, other];
    expect(open(groups, "pull 2", PULL, "keep", { recent: ["side"] }).at).toEqual({ group: "other", index: 1 });
    expect(open(groups, "context", CONTEXT, "look", { recent: ["main", "other", "side"] }).at).toMatchObject({
      group: "other",
    });
  });

  it("does not take a floating group for the side", () => {
    const floating = group("floating", "side", [tab("files", FILES)], false);
    expect(open([MAIN, floating], "context", CONTEXT).at).toEqual({ beside: undefined, direction: "right" });
  });
});

describe("what is only looked at", () => {
  const side = group("side", "side", [tab("files", FILES), tab("context", CONTEXT), tab("page", BROWSER)]);
  const previews = new Set(["context"]);

  it("gives way to the next one, in its place", () => {
    expect(open([MAIN, side], "pull", PULL, "look", { previews })).toEqual({
      at: { group: "side", index: 1 },
      instead: "context",
      isPreview: true,
      isInFront: true,
      isShown: false,
      isMarked: false,
    });
  });

  it("stays beside what is opened to stay, or is of another kind", () => {
    for (const [of, press] of [
      [PULL, "keep"],
      [PULL, "behind"],
      [BROWSER, "look"],
    ] as const) {
      expect(open([MAIN, side], "next", of, press, { previews })).toMatchObject({
        instead: undefined,
        isPreview: false,
      });
    }
  });

  it("is kept once it is pressed twice, and not by another look", () => {
    expect(open([MAIN, side], "context", CONTEXT, "look", { previews }).isPreview).toBe(true);
    expect(open([MAIN, side], "context", CONTEXT, "keep", { previews }).isPreview).toBe(false);
  });

  it("never takes the place of a thread", () => {
    expect(open([MAIN], "file", FILE)).toMatchObject({ instead: undefined, isPreview: true });
    expect(open([MAIN], "three", THREAD).isPreview).toBe(false);
    const main = group("main", "main", [tab("one", THREAD), tab("a.ts", FILE)]);
    expect(open([main], "b.ts", FILE, "look", { previews: new Set(["a.ts"]) }).instead).toBe("a.ts");
  });
});

describe("how it was pressed", () => {
  it("opens beside the group of its area, or in the one that is there already", () => {
    expect(open([MAIN, SIDE], "context", CONTEXT, "side").at).toEqual({ beside: "side", direction: "right" });
    const other = group("other", "side", [tab("page", BROWSER)]);
    expect(open([MAIN, SIDE, other], "context", CONTEXT, "side").at).toMatchObject({ group: "other" });
    expect(open([MAIN], "context", CONTEXT, "side").at).toEqual({ beside: undefined, direction: "right" });
  });

  it("moves what is open to the side, unless it is there or alone", () => {
    expect(open([MAIN, SIDE], "two", THREAD, "side")).toMatchObject({
      at: { beside: "main", direction: "right" },
      isInFront: true,
    });
    const other = group("other", "main", [tab("three", THREAD), tab("four", THREAD)]);
    expect(open([MAIN, other], "four", THREAD, "side").at).toBeUndefined();
    expect(open([group("main", "main", [tab("one", THREAD)])], "one", THREAD, "side").at).toBeUndefined();
  });

  it("opens behind what the person looks at", () => {
    expect(open([MAIN, SIDE], "pull", PULL, "behind")).toMatchObject({ isInFront: false, isMarked: false });
    expect(open([MAIN, SIDE], "files", FILES, "behind")).toMatchObject({ at: undefined, isInFront: false });
  });
});

describe("what is opened with the + of a group", () => {
  const low = group("low", "bottom", [tab("shell", TERMINAL)]);
  const groups = [MAIN, SIDE, low];
  const add = (from: string, id: string, of: TabKind, press: Press = "look", more?: Partial<Arrangement>) =>
    placeOf(arrangement(groups, more), { id, kind: of, press, from });

  it("opens there, whatever it is and wherever it was moved to", () => {
    expect(add("main", "page", BROWSER).at).toEqual({ group: "main", index: 2 });
    expect(add("side", "changes", CHANGES).at).toEqual({ group: "side", index: 1 });
    expect(add("low", "three", THREAD).at).toEqual({ group: "low", index: 1 });
    expect(add("main", "page", BROWSER, "look", { homes: { [BROWSER.name]: "side" } }).at).toMatchObject({
      group: "main",
    });
  });

  it("brings what is open in another group, as it was", () => {
    const place = { instead: undefined, isInFront: true, isMarked: false };
    expect(add("main", "files", FILES)).toMatchObject({ at: { group: "main", index: 2 }, ...place });
    const looked = [MAIN, group("side", "side", [tab("context", CONTEXT)])];
    const bring = (previews: ReadonlyArray<string>) =>
      placeOf(arrangement(looked, { previews: new Set(previews) }), {
        id: "context",
        kind: CONTEXT,
        press: "look",
        from: "main",
      });
    expect(bring([])).toMatchObject({ at: { group: "main" }, isPreview: false });
    expect(bring(["context"])).toMatchObject({ at: { group: "main" }, isPreview: true });
  });

  it("goes to a conversation or a terminal that is open, and leaves what is there already", () => {
    expect(add("side", "one", THREAD)).toMatchObject({ at: undefined, isInFront: true });
    expect(add("main", "shell", TERMINAL)).toMatchObject({ at: undefined, isInFront: true });
    expect(add("side", "files", FILES)).toMatchObject({ at: undefined, isInFront: true });
  });

  it("opens beside that group when it is pressed for the side", () => {
    expect(add("main", "page", BROWSER, "side").at).toEqual({ beside: "main", direction: "right" });
  });
});

describe("what an agent opens", () => {
  it("comes up behind, with a mark", () => {
    expect(open([MAIN, SIDE], "page", BROWSER, "offer")).toEqual({
      at: { group: "side", index: 1 },
      instead: undefined,
      isPreview: false,
      isInFront: false,
      isShown: false,
      isMarked: true,
    });
  });

  it("makes no new group, as that would take room: it waits beside the conversation", () => {
    expect(open([MAIN], "page", BROWSER, "offer").at).toEqual({ group: "main", index: 2 });
    expect(open([MAIN], "shell", TERMINAL, "offer").at).toEqual({ group: "main", index: 2 });
  });

  it("comes before the others beside it for who wants that, and the person stays where they are", () => {
    const shown = { isInFront: false, isShown: true };
    expect(open([MAIN, SIDE], "page", BROWSER, "show")).toMatchObject({ at: { group: "side", index: 1 }, ...shown });
    expect(open([MAIN, SIDE], "files", FILES, "show")).toMatchObject({ at: undefined, ...shown });
    expect(open([MAIN], "page", BROWSER, "show")).toMatchObject({
      at: { beside: undefined, direction: "right" },
      ...shown,
    });
  });

  it("never comes before what the person is in", () => {
    const behind = { isInFront: false, isShown: false, isMarked: true };
    const recent = { recent: ["side", "main"] };
    expect(open([MAIN, SIDE], "page", BROWSER, "show", recent)).toMatchObject(behind);
    expect(open([MAIN, SIDE], "files", FILES, "show", recent)).toMatchObject(behind);
    expect(open([MAIN, SIDE], "page", { ...BROWSER, area: "main" }, "show")).toMatchObject(behind);
  });
});

describe("a tab that is maximized", () => {
  const cover = { id: "one", group: "main", kind: CONVERSATION };
  const changes = { id: "changes", group: "main", kind: "changes" };

  it("gives way to whatever else the person goes to", () => {
    expect(coverAfter(cover, { id: "files", group: "side", kind: "files" }, false)).toBeUndefined();
    expect(coverAfter(cover, { id: "file", group: "main", kind: "file" }, false)).toBeUndefined();
    expect(coverAfter(undefined, cover, false)).toBeUndefined();
  });

  it("hands it on to the next of its kind in the same strip", () => {
    const two = { ...cover, id: "two" };
    expect(coverAfter(cover, two, false)).toMatchObject(two);
    expect(coverAfter(cover, { ...two, group: "other" }, false)).toBeUndefined();
  });

  it("may come up so by itself, and leads back to how it was before", () => {
    expect(coverAfter(undefined, changes, true)).toMatchObject(changes);
    const over = coverAfter(cover, changes, true);
    expect(over).toMatchObject(changes);
    expect(coverAfter(over, cover, false)).toEqual(cover);
    expect(coverAfter(over, { ...cover, id: "two" }, false)).toBeUndefined();
  });
});

it("takes a group for what all its tabs are, and leaves a mixed one what it was", () => {
  expect(areaOf([FILES, CONTEXT], "main")).toBe("side");
  expect(areaOf([THREAD, FILES], "main")).toBe("main");
  expect(areaOf([THREAD, FILES], "side")).toBe("side");
  // One that was kept before anybody asked.
  expect(areaOf([FILES, THREAD], undefined)).toBe("main");
});

it("leaves the side the side while something is there, unless that is a conversation", () => {
  expect(areaOf([FILE], "side")).toBe("side");
  expect(areaOf([BROWSER], "bottom")).toBe("bottom");
  expect(areaOf([THREAD], "side")).toBe("main");
});

it("brings all tabs together, one group for each area", () => {
  const groups = [
    group("main", "main", [tab("one", THREAD), tab("page 1", BROWSER)]),
    group("context", "side", [tab("context", CONTEXT)]),
    group("page", "side", [tab("page 2", BROWSER), tab("two", THREAD)]),
    group("floating", "bottom", [tab("shell", TERMINAL)], false),
  ];
  expect(tidied(arrangement(groups, { recent: ["page", "main"] }))).toEqual([
    { area: "main", group: "main", tabs: ["one", "two"] },
    { area: "side", group: "page", tabs: ["page 1", "context", "page 2"] },
    { area: "bottom", group: undefined, tabs: ["shell"] },
  ]);
});

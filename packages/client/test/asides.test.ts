import { describe, expect, it } from "vite-plus/test";

import { asideOf, stillHidden } from "../src/tabs/asides.ts";
import type { PartOfScreen } from "../src/tabs/asides.ts";
import type { Area } from "../src/tabs/placement.ts";

const part = (area: Area, how: "seen" | "unseen" | "new" = "seen"): PartOfScreen => ({
  area,
  isInSight: how === "seen",
  isMarked: how === "new",
});
const NOTHING = new Set<Area>();

describe("what is beside the conversations", () => {
  it("has nothing yet, is shown, or is hidden", () => {
    expect(asideOf([part("main"), part("side")], "bottom", NOTHING)).toBe("none");
    expect(asideOf([part("main"), part("bottom")], "bottom", NOTHING)).toBe("shown");
    expect(asideOf([part("main"), part("bottom", "unseen")], "bottom", new Set(["bottom"]))).toBe("hidden");
  });

  it("is shown as long as one part of it is", () => {
    expect(asideOf([part("main"), part("side", "new"), part("side")], "side", NOTHING)).toBe("shown");
  });

  it("says that something new waits there, and only there", () => {
    const parts = [part("main"), part("side", "unseen"), part("bottom", "new")];
    const hidden = new Set<Area>(["side", "bottom"]);
    expect([asideOf(parts, "bottom", hidden), asideOf(parts, "side", hidden)]).toEqual(["waiting", "hidden"]);
  });

  it("stays where it is all there is, also beside what is hidden", () => {
    expect(asideOf([part("bottom")], "bottom", NOTHING)).toBe("alone");
    expect(asideOf([part("side", "unseen"), part("bottom")], "bottom", new Set(["side"]))).toBe("alone");
    expect(asideOf([part("side"), part("bottom")], "bottom", NOTHING)).toBe("shown");
  });
});

describe("what is hidden", () => {
  const both = new Set(["side", "bottom"] as const);

  it("stays so beside something else", () => {
    expect(stillHidden(both, ["main", "side", "bottom"])).toEqual(both);
    expect(stillHidden(new Set(["side"]), ["bottom", "side"])).toEqual(new Set(["side"]));
  });

  it("is forgotten once nothing is there", () => {
    expect(stillHidden(both, ["main", "bottom"])).toEqual(new Set(["bottom"]));
  });

  it("comes up when all else is gone", () => {
    expect(stillHidden(both, ["side", "bottom"])).toEqual(new Set());
    expect(stillHidden(both, ["side"])).toEqual(new Set());
  });
});

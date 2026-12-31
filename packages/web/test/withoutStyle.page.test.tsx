import { afterwards, draw } from "./draw.ts";
import { refuseNoMotion } from "./asBrowsersMove.ts";
import { placeOnPage } from "./page.ts";

import type { Anchor } from "@loft/ui/anchor";
import { ChangedTree } from "@loft/ui/ChangedTree";
import { easeHeight, moveFold } from "@loft/ui/foldMotion";
import { keptHere } from "@loft/ui/kept";
import { slide } from "@loft/ui/slide";
import { beforeEach, expect, it, vi } from "vite-plus/test";

// A page whose style sheet did not come, which says how long something moves and how high a row is.

let durations: Array<unknown>;
beforeEach(() => {
  durations = [];
  vi.stubGlobal("CSS", { supports: () => true });
  Object.assign(HTMLElement.prototype, {
    checkVisibility: () => true,
    animate: (_frames: unknown, timing: KeyframeAnimationOptions) => {
      refuseNoMotion(timing);
      durations.push(timing.duration);
      return { playState: "finished", cancel: () => undefined };
    },
  });
  afterwards(() => {
    vi.unstubAllGlobals();
  });
});

const element = () => {
  const place = placeOnPage();
  afterwards(() => {
    place.remove();
  });
  return place;
};

it("folds and unfolds at once", () => {
  const fold = { folded: "0px", lies: false, onEnd: () => undefined };
  expect(moveFold(element(), { ...fold, isOpening: true })).toBe(false);
  expect(moveFold(element(), { ...fold, isOpening: false, lies: true })).toBe(false);
});

it("has everything else at its place at once", async () => {
  easeHeight(element(), 40, { fades: true });
  const root = element();
  slide(root, () => new Map([...root.children].map((child) => [child.id, child as HTMLElement])));
  root.append(Object.assign(document.createElement("div"), { id: "new" }));
  await vi.waitFor(() => {
    expect(durations).toEqual([0, 0]);
  });
});

it("shows a tree", async () => {
  const view = { folded: new Set<string>(), onFold: () => undefined, kept: keptHere<Anchor>() };
  const size = { width: null, setWidth: () => undefined };
  const file = { path: "src/tides.ts", from: null, kind: "Modified", added: 1, removed: 0 } as const;
  draw(<ChangedTree files={[file]} view={view} size={size} onSelect={() => undefined} />);
  await vi.waitFor(() => {
    const rows = document.querySelector("file-tree-container")?.shadowRoot?.querySelectorAll("[data-item-path]");
    expect([...(rows ?? [])].map((row) => row.getAttribute("data-item-path"))).toEqual(["src/", "src/tides.ts"]);
  });
});

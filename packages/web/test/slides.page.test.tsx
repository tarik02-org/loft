import { draw } from "./draw.ts";
import { refuseNoMotion } from "./asBrowsersMove.ts";

import { slides, Slides } from "@loft/ui/Slides";
import { createRef } from "react";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { createStore, useStore } from "zustand";

// Nothing is laid out here: each row is 20 high, below the one before it, in a list that shows ten.
const HIGH = 20;

/** What moved: which row, from how far below its place, and whether it came or went on the way. */
let moved: Array<readonly [row: string, from: string, opacity: unknown]>;
let now = 5000;
beforeEach(() => {
  moved = [];
  now = 5000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const list = this.closest("nav");
    const at = [...(list?.querySelectorAll("[data-slides]") ?? [])].indexOf(this);
    return at === -1 ? new DOMRect(0, 0, 200, 10 * HIGH) : new DOMRect(0, at * HIGH, 200, HIGH);
  });
  Object.assign(HTMLElement.prototype, {
    animate(
      this: HTMLElement,
      { transform, opacity }: { transform: ReadonlyArray<string>; opacity?: unknown },
      timing: KeyframeAnimationOptions,
    ) {
      // How long it takes is said by the app's styles, which are not there.
      refuseNoMotion(timing);
      moved.push([this.textContent, transform.join(" → "), opacity]);
      return { playState: "finished", cancel: () => undefined };
    },
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

interface Lists {
  readonly open: ReadonlyArray<string>;
  readonly settled: ReadonlyArray<string>;
  readonly isOpen?: boolean;
}
const rowOf = (name: string) => (
  <div key={name} {...slides(name)}>
    <a href={`#${name}`}>{name}</a>
  </div>
);
function drawn(first: Lists) {
  const lists = createStore<Lists>(() => first);
  const list = createRef<HTMLElement>();
  function List() {
    const { open, settled, isOpen = false } = useStore(lists);
    const homesOf = (name: string) => (open.includes(name) ? [] : settled.includes(name) ? ["settled"] : undefined);
    return (
      <nav ref={list}>
        <Slides list={list} homesOf={homesOf}>
          <section>{open.map(rowOf)}</section>
          <h2 {...slides("settled")}>Settled</h2>
          <section>{isOpen && settled.map(rowOf)}</section>
        </Slides>
      </nav>
    );
  }
  const { place } = draw(<List />);
  now += 2000;
  return {
    place,
    show: (next: Lists) => {
      moved = [];
      flushSync(() => {
        lists.setState(next, true);
      });
      return moved;
    },
  };
}

it("has rows go from where they were to where they are, also into another part of the list", () => {
  const { show } = drawn({ open: ["a", "b", "c"], settled: ["d"], isOpen: true });
  // The order was a, b, c, Settled, d.
  expect(show({ open: ["b", "c"], settled: ["a", "d"], isOpen: true })).toEqual([
    ["b", "translateY(20px) → none", undefined],
    ["c", "translateY(20px) → none", undefined],
    ["Settled", "translateY(20px) → none", undefined],
    ["a", "translateY(-60px) → none", undefined],
  ]);
  expect(show({ open: ["b", "c"], settled: ["a", "d"], isOpen: true })).toEqual([]);
});

it("has a row go into what is folded, and come out of it again", () => {
  const { place, show } = drawn({ open: ["a", "b"], settled: ["c"] });
  expect(show({ open: ["b"], settled: ["a", "c"] })).toEqual([
    ["b", "translateY(20px) → none", undefined],
    ["Settled", "translateY(20px) → none", undefined],
    // A copy, as the row is gone.
    ["a", "none → translateY(20px)", ["1", "0"]],
  ]);
  expect(place.querySelectorAll("[data-slides=a]")).toHaveLength(0);
  expect(show({ open: ["a", "b"], settled: ["c"] })).toEqual([
    ["a", "translateY(20px) → none", ["0", "1"]],
    ["b", "translateY(-20px) → none", undefined],
    ["Settled", "translateY(-20px) → none", undefined],
  ]);
});

it("lets a new row appear, and does not move what is out of sight", () => {
  const { show } = drawn({ open: ["a"], settled: [] });
  expect(show({ open: ["new", "a"], settled: [] })[0]).toEqual(["new", "translateY(0px) → none", ["0", "1"]]);
  const many = Array.from({ length: 30 }, (_, index) => `row ${index}`);
  show({ open: many, settled: [] });
  const last = show({ open: ["first", ...many], settled: [] }).map(([row]) => row);
  expect(last).toContain("row 8");
  expect(last).not.toContain("row 12");
});

it("keeps the focus with its row, and moves nothing while the page has only just come", () => {
  const { place, show } = drawn({ open: ["a", "b"], settled: [], isOpen: true });
  place.querySelector<HTMLElement>("[data-slides=a] a")?.focus();
  show({ open: ["b"], settled: ["a"], isOpen: true });
  expect(document.activeElement?.textContent).toBe("a");
  document.dispatchEvent(new Event("visibilitychange"));
  expect(show({ open: ["a", "b"], settled: [], isOpen: true })).toEqual([]);
  now += 2000;
  expect(show({ open: ["b", "a"], settled: [], isOpen: true })).not.toEqual([]);
});

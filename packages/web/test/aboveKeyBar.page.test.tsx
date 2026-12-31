import { sizePage, WIDE } from "./page.ts";
import { draw } from "./draw.ts";

import { beforeEach, expect, it, vi } from "vite-plus/test";

import { AboveKeyBar } from "../src/components/frame/AboveKeyBar.tsx";

const seen = Object.assign(new EventTarget(), { scale: 1, height: 802, offsetTop: 0 });
Object.defineProperty(window, "visualViewport", { value: seen, configurable: true });
Object.defineProperty(document.documentElement, "clientWidth", { value: 1194 });
Object.defineProperty(document.documentElement, "clientHeight", { value: 802 });
// Nothing has a place on this page.
vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(320, 790, 494, 0));

const see = (part: Partial<typeof seen>) => {
  Object.assign(seen, part);
  seen.dispatchEvent(new Event("resize"));
};
const theBarComes = () => see({ height: 733.5 });
const theBarGoes = () => see({ height: 802 });

const begin = () => {
  sizePage(WIDE);
  const { place } = draw(
    <>
      <input name="search" />
      <div>
        <input name="message" />
        <AboveKeyBar />
      </div>
      <div data-base-ui-portal="">
        <input name="menu" />
      </div>
    </>,
  );
  return {
    focus: (name: string) => place.querySelector<HTMLElement>(`[name=${name}]`)?.focus(),
    lift: () => Number.parseFloat(place.querySelector<HTMLElement>("[aria-hidden]")?.style.height || "0"),
  };
};
beforeEach(() => {
  see({ scale: 1, height: 802 });
});

it("lifts the field that has the focus while the bar is there", () => {
  const { focus, lift } = begin();
  focus("message");
  expect(lift()).toBe(0);
  theBarComes();
  expect(lift()).toBe(56.5);
  theBarGoes();
  expect(lift()).toBe(0);
});

it("goes with the focus from field to field, and stays below a menu of its own", () => {
  const { focus, lift } = begin();
  focus("search");
  theBarComes();
  expect(lift()).toBe(0);
  focus("message");
  expect(lift()).toBe(56.5);
  focus("menu");
  expect(lift()).toBe(56.5);
  focus("search");
  expect(lift()).toBe(0);
});

it("stays where it is while somebody looks closer", () => {
  const { focus, lift } = begin();
  focus("message");
  see({ scale: 2, height: 733.5 });
  expect(lift()).toBe(0);
});

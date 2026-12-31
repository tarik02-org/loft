import { draw } from "./draw.ts";

import { ShownThing } from "@loft/ui/ShownThing";
import { Things } from "@loft/ui/Things";
import { Tips } from "@loft/ui/Tip";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

/** Says which rows are near, as nothing has a place on this page. */
let near: (names: ReadonlyArray<string>) => void;
beforeEach(() => {
  const all = new Set<Element>();
  let tell: IntersectionObserverCallback | undefined;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(told: IntersectionObserverCallback) {
        tell = told;
      }
      observe(row: Element) {
        all.add(row);
      }
      unobserve(row: Element) {
        all.delete(row);
      }
      disconnect() {
        all.clear();
      }
    },
  );
  near = (names) => {
    const entries = [...all].map((target) => ({
      target,
      isIntersecting: names.some((name) => target.textContent === name),
    }));
    flushSync(() => {
      // SAFETY: that is all that whoever asks looks at.
      tell?.(entries as unknown as Array<IntersectionObserverEntry>, {} as IntersectionObserver);
    });
  };
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const piers = (count: number) => Array.from({ length: count }, (_, index) => `pier ${index}`);
const list = (names: ReadonlyArray<string>, cameFor?: string) =>
  draw(
    <Tips>
      <ShownThing value={{ id: cameFor, visit: 0 }}>
        <Things
          id="piers"
          title="Piers"
          empty="None."
          things={names}
          keyOf={(name) => name}
          nameOf={(name) => name}
          detail={(name) => `All of ${name}`}
          onRemove={() => Promise.resolve()}
        />
      </ShownThing>
    </Tips>,
  ).place;
const drawnIn = (place: Element) =>
  [...place.querySelectorAll("[aria-label^='More for ']")].map((one) => one.getAttribute("aria-label")?.slice(9));
const namesIn = (place: Element) => [...place.querySelectorAll("[data-setting] h3")].map((one) => one.textContent);

it("draws a short list whole", () => {
  expect(drawnIn(list(piers(40)))).toEqual(piers(40));
});

it("has the names of all of a long one on the page, and draws a row once it is near", () => {
  const place = list(piers(2000));
  expect(namesIn(place)).toEqual(piers(2000));
  expect(drawnIn(place).length).toBeLessThan(50);
  expect(drawnIn(place)).not.toContain("pier 1200");
  near(["pier 1200", "pier 1201"]);
  expect(drawnIn(place).slice(-2)).toEqual(["pier 1200", "pier 1201"]);
  expect(namesIn(place)).toEqual(piers(2000));
});

it("leads whoever comes for one that is not drawn yet to its place", () => {
  const into = vi.spyOn(Element.prototype, "scrollIntoView");
  const place = list(piers(2000), "pier 1500");
  expect(into.mock.contexts.map((mark) => (mark as Element).closest("[data-setting]")?.textContent)).toContain(
    "pier 1500",
  );
  near(["pier 1500"]);
  expect(drawnIn(place)).toContain("pier 1500");
});

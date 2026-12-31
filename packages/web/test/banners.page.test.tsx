import { draw } from "./draw.ts";

import { Banners } from "@loft/ui/Banners";
import type { Banner } from "@loft/ui/Banners";
import { CALM } from "@loft/ui/wornMarks";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";
import { createStore, useStore } from "zustand";
import type { StoreApi } from "zustand";

// What has folded is gone at once.
document.documentElement.setAttribute(CALM, "");

const banner = (title: string, more: Partial<Banner> = {}): Banner => ({
  id: title,
  tone: "plain",
  icon: null,
  title,
  ...more,
});

const Shown = ({ banners }: { readonly banners: StoreApi<ReadonlyArray<Banner>> }) => (
  <Banners banners={useStore(banners)} />
);
function drawn(first: ReadonlyArray<Banner>) {
  const banners = createStore(() => first);
  const { place } = draw(<Shown banners={banners} />);
  return {
    place,
    show: (next: ReadonlyArray<Banner>) => {
      flushSync(() => {
        banners.setState(next, true);
      });
    },
  };
}
/** Without those that fold away. */
const titles = (place: HTMLElement) =>
  [...place.querySelectorAll("[data-fold=open]")].map(({ textContent }) => textContent);

it("keeps each at its place as others come, go and come back", () => {
  const [low, high, wind] = [banner("Low tide"), banner("High tide"), banner("Wind")];
  const { place, show } = drawn([low, wind]);
  show([low, high, wind]);
  expect(titles(place)).toEqual(["Low tide", "High tide", "Wind"]);
  show([wind]);
  expect(titles(place)).toEqual(["Wind"]);
  show([high, wind]);
  expect(titles(place)).toEqual(["High tide", "Wind"]);
  show([low, high, wind]);
  expect(titles(place)).toEqual(["Low tide", "High tide", "Wind"]);
});

it("adds all that was said to the short of it", () => {
  const { place } = drawn([banner("Aground", { detail: "Too shallow", whole: "depth: 0.4 m" })]);
  const press = (name: string) => {
    flushSync(() => {
      place.querySelector<HTMLElement>(`[aria-label='${name}']`)?.click();
    });
  };
  expect(place.textContent).toContain("Too shallow");
  expect(place.textContent).not.toContain("depth");
  press("Show all");
  expect(place.textContent).toContain("Too shallowdepth: 0.4 m");
  expect(place.querySelector("[aria-label='Show less']")).not.toBeNull();
});

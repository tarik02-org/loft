import { draw } from "./draw.ts";

import { Toasts } from "@loft/ui/toasts";
import { TroubleNote } from "@loft/ui/Trouble";
import { expect, it } from "vite-plus/test";

const hasStrip = () => document.documentElement.hasAttribute("data-has-strip");

it("says on the page that it begins below a strip, for as long as one of them is there", () => {
  const one = draw(<TroubleNote kind="outdated" isStrip />);
  const other = draw(<TroubleNote kind="outdated" isStrip />);
  const floating = draw(<TroubleNote kind="outdated" />);
  expect(hasStrip()).toBe(true);
  one.leave();
  expect(hasStrip()).toBe(true);
  other.leave();
  expect(hasStrip()).toBe(false);
  floating.leave();
  expect(hasStrip()).toBe(false);
});

it("positions notices below --title-bar-height so window controls never cover their buttons", () => {
  const strip = draw(<TroubleNote kind="offline" isStrip />);
  const stripEl = document.querySelector<HTMLElement>('[role="status"]');
  expect(stripEl?.className).toContain("top-[calc(var(--phone-top,0px)+var(--title-bar-height,0px))]");
  strip.leave();

  const floating = draw(<TroubleNote kind="outdated" />);
  const floatingEl = document.querySelector<HTMLElement>('[role="status"]');
  expect(floatingEl?.className).toContain(
    "md:top-[calc(--spacing(2)+var(--safe-top,0px)+var(--title-bar-height,0px))]",
  );
  floating.leave();

  const toasts = draw(<Toasts />);
  const viewport = document.querySelector<HTMLElement>(".stays-over-pages");
  expect(viewport?.className).toContain("md:top-[calc(--spacing(2)+var(--safe-top,0px)+var(--title-bar-height,0px))]");
  toasts.leave();
});

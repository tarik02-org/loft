import { colorTitleBar, KEPT_AS, putOn } from "../src/appearance/worn.ts";
import type { Worn } from "../src/appearance/worn.ts";
import { TITLE_BAR } from "./titleBar.ts";

// Dresses the page before anything of it is drawn, with what `src/appearance/wear.ts` has kept.

/** What was kept, as far as it can be read: nobody but the app writes it, and without it the page is as at first. */
const kept = (): Partial<Worn> => {
  try {
    return JSON.parse(localStorage.getItem(KEPT_AS) ?? "{}");
  } catch {
    return {};
  }
};

const {
  mode = "system",
  motion = "system",
  closeButtons = "system",
  closeOnIcon = false,
  light = {},
  dark = {},
  fonts = ["Golos Text", "Geist Mono"],
} = kept();
const worn = putOn({ mode, motion, closeButtons, closeOnIcon, light, dark });
colorTitleBar(worn.properties["--sidebar"] ?? TITLE_BAR[worn.mode]);
for (const link of document.querySelectorAll<HTMLLinkElement>("link[data-font]")) {
  if (fonts.includes(link.dataset["font"] ?? "")) {
    link.rel = "preload";
  }
}

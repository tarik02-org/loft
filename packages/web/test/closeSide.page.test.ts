import { openApp } from "./app.ts";

import { USUAL } from "@loft/domain/Theme";
import type { Chosen } from "@loft/domain/Theme";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { wear } from "../src/appearance/wear.ts";

let chosen: Chosen = USUAL;
let revision = 1;
const app = await openApp(["tides"], (server) => {
  server.answer("themes.appearance", () => ({ revision, themes: [], chosen }));
  server.answer("themes.change", (change) => {
    chosen = change.chosen ?? chosen;
    revision += 1;
    return { revision, themes: [], chosen };
  });
});

const isLeft = () => document.documentElement.hasAttribute("data-closes-left");
const closedOn = (closeButtons: Chosen["closeButtons"]) => {
  wear({ revision, themes: [], chosen: { ...USUAL, closeButtons } });
  return isLeft() ? "left" : "right";
};
const isOnIcon = () => document.documentElement.hasAttribute("data-closes-on-icon");
const onIconSwitch = () => document.querySelector<HTMLElement>(`[role=switch][aria-label="Replace the tab's icon"]`);
const isOnIconWith = (closeButtons: Chosen["closeButtons"]) => {
  wear({ revision, themes: [], chosen: { ...USUAL, closeButtons, closeOnIcon: true } });
  return isOnIcon();
};
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
/** A device, and where its window has buttons of its own over the page, if it has. */
const lookOn = (device: string, buttons?: "left" | "right") => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(device);
  Object.defineProperty(navigator, "windowControlsOverlay", {
    configurable: true,
    value:
      buttons === undefined
        ? undefined
        : {
            visible: true,
            getTitlebarAreaRect: () => new DOMRect(buttons === "left" ? 80 : 0, 0, 1000, 36),
          },
  });
};
afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "windowControlsOverlay");
});

describe("the side on which things are closed", () => {
  it("is as the system has it: left on a Mac, right elsewhere", () => {
    lookOn(MAC);
    expect(closedOn("system")).toBe("left");
    lookOn(WINDOWS);
    expect(closedOn("system")).toBe("right");
  });

  it("is that of the window's own buttons, where they can be seen", () => {
    lookOn(WINDOWS, "left");
    expect(closedOn("system")).toBe("left");
    lookOn(MAC, "right");
    expect(closedOn("system")).toBe("right");
  });

  it("is the one that is chosen, whatever the system has", () => {
    lookOn(MAC, "left");
    expect(closedOn("right")).toBe("right");
    lookOn(WINDOWS, "right");
    expect(closedOn("left")).toBe("left");
  });
});

it("has a tab's button in the place of its icon only on the left", () => {
  lookOn(MAC);
  expect((["system", "left", "right"] as const).map(isOnIconWith)).toEqual([true, true, false]);
  lookOn(WINDOWS);
  expect(isOnIconWith("system")).toBe(false);
});

it("is chosen in the settings, where it holds at once", async () => {
  window.history.pushState(null, "", "/?settings=appearance");
  await app.press("Left");
  await app.until("the left side", isLeft);
  await app.until("the change", () => app.server.asked("themes.change").length > 0);
  expect(app.server.asked("themes.change").at(-1)?.chosen).toMatchObject({ closeButtons: "left" });
  onIconSwitch()?.click();
  await app.until("the button on the icon", isOnIcon);
  await app.press("Right");
  await app.until("the right side", () => !isLeft());
  await app.until("no switch for it", () => onIconSwitch() === null);
});

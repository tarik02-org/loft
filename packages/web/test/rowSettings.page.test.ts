import { openApp } from "./app.ts";

import { expect, it } from "vite-plus/test";

const app = await openApp(["Tides"]);

const inBottom = () => document.querySelector('[aria-label="Bottom"] [aria-label="Edit Time"]') !== null;

it("moves a field without dragging, and resets only the rows being edited", async () => {
  window.history.pushState(null, "", "/?settings=appearance&row=part:rows");

  await app.press("Edit Time");
  await app.press("Move to Bottom");
  await app.until("the time at the bottom", inBottom);

  await app.press("Mobile home");
  expect((await app.button("Balanced")).getAttribute("aria-pressed")).toBe("true");
  await app.press("Rich card");

  await app.press("Desktop sidebar");
  expect(inBottom()).toBe(true);

  await app.press("Reset to default");
  await app.until("compact rows", () => !inBottom());
  expect((await app.button("Compact")).getAttribute("aria-pressed")).toBe("true");

  await app.press("Mobile home");
  expect((await app.button("Rich card")).getAttribute("aria-pressed")).toBe("true");
});

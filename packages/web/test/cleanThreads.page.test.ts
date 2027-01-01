import { openApp } from "./app.ts";

import type { GlobalSettings } from "@loft/domain/Settings";
import { changedBy } from "@loft/domain/SettingsChange";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

let everywhere: GlobalSettings = { files: { keepDays: 7 } };
const app = await openApp(["Tidewatch"], (loft) => {
  loft.answer("settings.get", () => everywhere);
  loft.answer("settings.change", (change) => {
    everywhere = changedBy(everywhere, change);
    return everywhere;
  });
  loft.answer("storages.list", () => []);
});

const field = () =>
  document.querySelector<HTMLElement>('[role=dialog] [role=combobox][aria-label="Clean up old threads"]');
const options = () => [...document.querySelectorAll<HTMLElement>("[role=option]")];
const choose = async (choice: string) => {
  await app.press("Clean up old threads");
  await app.until("the choices", () => options().length > 0);
  expect(options().map(({ textContent }) => textContent)).toEqual(["Never", "After 30 days", "After 90 days"]);
  flushSync(() => {
    options()
      .find(({ textContent }) => textContent === choice)
      ?.click();
  });
  await app.until(choice, () => field()?.textContent === choice);
};

it("never cleans up old threads at first, and does after as many days as somebody chooses", async () => {
  window.history.pushState(null, "", "/?settings=files");
  await app.until("the setting", () => field()?.textContent === "Never");
  await choose("After 30 days");
  await app.until("it kept", () => everywhere.files?.cleanThreadsAfterDays === 30);
  expect(everywhere.files).toEqual({ keepDays: 7, cleanThreadsAfterDays: 30 });
  await choose("Never");
  await app.until("it gone", () => everywhere.files?.cleanThreadsAfterDays === undefined);
  expect(everywhere.files).toEqual({ keepDays: 7 });
});

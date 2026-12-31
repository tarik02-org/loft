import { openApp } from "./app.ts";
import { PHONE, sizePage } from "./page.ts";

import { expect, it } from "vite-plus/test";

import { KEPT_AS, PLAN_ID, forgetPlans, isKnownHere, keptPlans } from "../src/start/plan.ts";

const cover = () => document.getElementById(PLAN_ID);

it("has the outline until the page is there, and keeps that page for the next time", async () => {
  sizePage(PHONE);
  window.history.pushState(null, "", "/threads/garden");
  // Somebody was here before.
  localStorage.setItem(KEPT_AS, "[]");
  document.body.insertAdjacentHTML("afterbegin", `<div id="${PLAN_ID}"></div>`);
  const app = await openApp(["garden"]);
  expect(cover()).not.toBeNull();
  /** How often the page says it as the outline goes. */
  let said: number | undefined;
  new MutationObserver(() => {
    said ??= cover() === null ? app.count("garden") : undefined;
  }).observe(document.body, { childList: true });
  await app.until("the outline to be gone", () => said !== undefined);
  // It goes only once the page is there: in one step, and not from one emptiness to another.
  expect(said).toBeGreaterThan(0);

  window.dispatchEvent(new Event("pagehide"));
  expect(keptPlans().map(({ path, isPhone }) => ({ path, isPhone }))).toEqual([
    { path: "/threads/garden", isPhone: true },
  ]);
  forgetPlans();
  expect(isKnownHere()).toBe(false);
});

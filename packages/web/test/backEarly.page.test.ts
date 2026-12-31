import { PHONE, sizePage } from "./page.ts";
import { agent, openApp, user } from "./app.ts";

import { expect, it } from "vite-plus/test";

/** Calls it once the tabs of a project are in the page, before any of them comes to the front. */
const onceTabsCome = (then: () => void) => {
  const observer = new MutationObserver(() => {
    if (document.querySelector("[data-phone]") !== null) {
      observer.disconnect();
      then();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
};

it("goes back from a thread just as its tabs come, and stays there", async () => {
  sizePage(PHONE);
  const app = await openApp(["tides"]);
  app.say("tides", "idle", [user("When is high water?"), agent("At noon")]);
  await app.button("Search");
  let isPressed = false;
  onceTabsCome(() => {
    document.querySelector<HTMLElement>("button[aria-label=Back]")?.click();
    isPressed = true;
  });
  await app.touch("tides");
  await app.until("the way back", () => isPressed);
  await app.until("the list", () => document.querySelector("h1")?.textContent === "Threads");
  expect(window.location.pathname).toBe("/threads");
});

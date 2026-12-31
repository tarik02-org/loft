import { openApp, user } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { offerOf } from "@loft/client/commands/offers";
import { PluginId } from "@loft/domain/Plugin";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vite-plus/test";

const PICK = "picker/pick";
const TOKEN = `ghp_${"a1B2".repeat(9)}`;

const overlay = () => document.querySelector("[data-element-picker]");
/** Clicks as browsers do, some of which say nothing there of the pointer. Answers whether the page has heard it. */
const press = (at: Element, Click: typeof MouseEvent = PointerEvent) => {
  // Nothing is laid out here, so the page does not know what is where.
  document.elementFromPoint = () => at;
  let isHeard = false;
  const hear = () => {
    isHeard = true;
  };
  at.addEventListener("click", hear);
  const where = { bubbles: true, cancelable: true, composed: true, clientX: 5, clientY: 5 };
  for (const event of [new PointerEvent("pointermove", where), new Click("click", where)]) {
    flushSync(() => {
      at.dispatchEvent(event);
    });
  }
  at.removeEventListener("click", hear);
  return isHeard;
};

it("puts what is pressed into the message without pressing it, and tells nothing that is secret", async () => {
  HTMLElement.prototype.showPopover = () => undefined;
  const app = await openApp(["tides"], (server) => {
    server.answer("plugins.watch", () => [[{ ...coding, id: PluginId.make("picker"), name: "Element picker" }]]);
  });
  app.say("tides", "idle", [user("When is high water?")]);
  await app.open("tides");
  await app.until("the picker", () => offerOf(PICK, false) !== undefined);

  const card = document.createElement("section");
  card.setAttribute("aria-label", "Harbour");
  card.innerHTML = `<input type="password" aria-label="Key" value="low-tide-7"><textarea aria-label="Note">high-tide-9</textarea><p title="${"~".repeat(380)}${TOKEN}">Pier ${TOKEN}</p>`;
  document.querySelector("main")?.append(card);

  // A file of the app that never comes, for which the element would wait.
  const { fetch: ask } = globalThis;
  const files = vi.spyOn(performance, "getEntriesByType").mockReturnValue([performance.mark("/assets/late.js")]);
  const asked = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((what, how) => (what === "/assets/late.js" ? new Promise(() => undefined) : ask(what, how)));
  offerOf(PICK, false)?.run();
  await app.until("the picker over the page", () => overlay() !== null);
  expect(press(card, MouseEvent)).toBe(false);
  await app.until("the element on its way", () => overlay()?.textContent.includes("Adding to your message") === true);
  const cancel = overlay()?.querySelector("button");
  expect(cancel && press(cancel, MouseEvent)).toBe(false);
  await app.until("the page without the picker", () => overlay() === null);
  expect(app.buttonsSaying('region "Harbour"')).toHaveLength(0);
  files.mockRestore();
  asked.mockRestore();

  offerOf(PICK, false)?.run();
  await app.until("the picker again", () => overlay() !== null);
  expect(press(card)).toBe(false);
  await app.until("the element in the message", () => app.buttonsSaying('region "Harbour"').length > 0);
  await app.until("the page as it was", () => overlay() === null);

  await app.press('Look at Frame: region "Harbour"');
  await app.until("what the agent gets", () => document.querySelector("[role=dialog] pre") !== null);
  const told = document.querySelector("[role=dialog] pre")?.textContent ?? "";
  expect(told).toContain('password "Key" [filled]');
  expect(told).toContain('textbox "Note" [filled]');
  expect(told).toContain("Pier ***");
  for (const secret of ["low-tide-7", "high-tide-9", "ghp_"]) {
    expect(told).not.toContain(secret);
  }
});

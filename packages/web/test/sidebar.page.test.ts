import { openApp } from "./app.ts";

import { beforeAll, expect, it } from "vite-plus/test";

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides", "charts"]);
});

it("puts a project aside that is settled, and back once it is reopened", async () => {
  await app.open("charts");
  const inSidebar = (name: string) => app.until(`${name} in the sidebar`, () => app.besides(name) !== undefined);
  await inSidebar("Settle tides");
  app.besides("Settle tides")?.click();
  await app.until("no tides among the open ones", () => app.besides("Settle tides") === undefined);
  // With how many there are.
  await inSidebar("Settled1");
  expect(app.besides("Reopen tides")).toBeUndefined();
  app.besides("Settled1")?.click();
  await inSidebar("Reopen tides");
  app.besides("Reopen tides")?.click();
  await inSidebar("Settle tides");
  expect(app.server.asked("projects.update")).toEqual([
    { projectId: "project of tides", settled: true },
    { projectId: "project of tides", settled: false },
  ]);
  expect(app.besides("Settle charts")).toBeDefined();
});

const buttons = () => [...document.querySelectorAll<HTMLElement>("button[aria-label$='the sidebar']")];
it("has one button that hides it and brings it back, which keeps the focus", async () => {
  await app.open("charts");
  await app.until("the sidebar", () => app.besides("Settle charts") !== undefined);
  const [button, ...others] = buttons();
  expect(others).toEqual([]);
  expect(button?.getAttribute("aria-label")).toBe("Hide the sidebar");
  button?.focus();
  button?.click();
  await app.until("it to be hidden", () => button?.getAttribute("aria-expanded") === "false");
  expect(buttons()).toEqual([button]);
  expect(button?.getAttribute("aria-label")).toBe("Show the sidebar");
  expect(document.activeElement).toBe(button);
  // Twice in a row, before anything has moved.
  button?.click();
  button?.click();
  button?.click();
  await app.until("it to be there", () => button?.getAttribute("aria-expanded") === "true");
  expect(buttons()).toEqual([button]);
  expect(document.activeElement).toBe(button);
});

it("leads who was in the sidebar to its button as a key hides it", async () => {
  await app.open("charts");
  await app.until("the sidebar", () => app.besides("Settle charts") !== undefined);
  app.besides("Settle charts")?.focus();
  app.key("b", { ctrlKey: true });
  await app.until("the button", () => document.activeElement?.getAttribute("aria-label") === "Show the sidebar");
  app.key("b", { ctrlKey: true });
  await app.until("it to be there", () => document.activeElement?.getAttribute("aria-expanded") === "true");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Hide the sidebar");
});

const entry = () =>
  [...document.querySelectorAll("[role=menuitemcheckbox]")].find(({ textContent }) => textContent === "Do not settle");
it("has a check in the menu of a project that is not to settle by itself, and takes it off again", async () => {
  await app.open("charts");
  await app.until("the sidebar", () => app.besides("Settle tides") !== undefined);
  const before = app.server.asked("projects.update").length;
  const row = () => app.besides("Settle tides");
  for (const isChecked of ["false", "true"]) {
    // A menu has what is known as it opens, so it is opened anew until the answer is there.
    await app.until(`the entry with ${isChecked}`, () => {
      if (entry() === undefined) {
        row()?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
      } else if (entry()?.getAttribute("aria-checked") !== isChecked) {
        app.key("Escape");
      }
      return entry()?.getAttribute("aria-checked") === isChecked;
    });
    await app.press("Do not settle");
    await app.until("no menu", () => entry() === undefined);
  }
  expect(app.server.asked("projects.update").slice(before)).toEqual([
    { projectId: "project of tides", settlesOnlyByHand: true },
    { projectId: "project of tides", settlesOnlyByHand: false },
  ]);
});

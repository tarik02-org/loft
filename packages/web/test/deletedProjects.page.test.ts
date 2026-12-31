import { agent, allHere, openApp, user } from "./app.ts";

import { afterEach, beforeAll, expect, it, vi } from "vite-plus/test";

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides", "charts", "shoals", "buoys", "wrecks"]);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const inSidebar = (name: string) =>
  app.until(`${name} in the sidebar`, () => app.besides(`Settle ${name}`) !== undefined);
const notInSidebar = (name: string) =>
  app.until(`no ${name} in the sidebar`, () => app.besides(`Settle ${name}`) === undefined);
/** Chooses "Delete…" in the menu of its row. */
const askRemove = async (name: string) => {
  await inSidebar(name);
  app.besides(`Settle ${name}`)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await app.press("Delete…");
  await app.until(`Delete “${name}”?`, () => dialog()?.textContent.includes(`Delete “${name}”?`) === true);
};
/** Chooses "Delete…" in the menu of its row, and confirms it. */
const remove = async (name: string) => {
  await askRemove(name);
  await app.press("Delete");
};
const dialog = () =>
  allHere("[role=alertdialog], [role=dialog]").findLast((one) => one.closest("[role=region]") === null);
const undo = async (says: string) => {
  const button = () =>
    [...document.querySelectorAll("button")].find(
      ({ textContent, parentElement }) => textContent === "Undo" && parentElement?.textContent.startsWith(says),
    );
  await app.until(`“${says}” with “Undo”`, () => button() !== undefined);
  button()?.click();
};
const goTo = (address: string) => {
  window.history.pushState(null, "", address);
};

it("asks before deleting a project without others inside, and Undo restores it", async () => {
  await app.open("charts");
  await askRemove("tides");
  expect(dialog()?.textContent).toContain("Delete “tides”?");
  expect(dialog()?.textContent).toContain("You can restore it from Recently deleted for 30 days.");
  expect(dialog()?.textContent).not.toContain("inside");
  expect(dialog()?.querySelector("[role=radiogroup]")).toBeNull();
  expect(app.server.asked("projects.remove")).toEqual([]);
  await app.press("Cancel");
  await app.until("the dialog closed", () => !app.asksSomething());
  expect(app.besides("Settle tides")).toBeDefined();
  expect(app.server.asked("projects.remove")).toEqual([]);
  await remove("tides");
  await notInSidebar("tides");
  await undo("Deleted: tides");
  await inSidebar("tides");
  expect(app.server.asked("projects.remove")).toEqual([{ projectId: "project of tides" }]);
});

it("lists deleted ones on the page of projects, to restore them or to delete them for good", async () => {
  goTo("/projects");
  await app.sees("Projects");
  await inSidebar("tides");
  expect(app.count("Recently deleted")).toBe(0);
  await remove("tides");
  await app.sees("Recently deleted");
  await app.sees("30 days left");
  await app.press("Restore tides");
  await app.misses("Recently deleted");
  await inSidebar("tides");
  await remove("tides");
  await app.press("Delete tides now");
  expect(app.server.asked("projects.removeForGood")).toEqual([]);
  await app.press("Delete now");
  await app.misses("Recently deleted");
  expect(app.server.asked("projects.removeForGood")).toEqual([{ projectId: "project of tides" }]);
  await notInSidebar("tides");
});

it("asks what becomes of projects inside", async () => {
  app.moveUnder("buoys", "shoals");
  await app.until("one inside of the other", () => app.besides("Fold shoals") !== undefined);
  goTo("/projects");
  await askRemove("shoals");
  expect(dialog()?.textContent).toContain("You can restore it from Recently deleted for 30 days.");
  expect(app.server.asked("projects.remove").some(({ projectId }) => projectId === "project of shoals")).toBe(false);
  await app.press("Is deleted too");
  await app.press("Delete");
  await app.sees("1 project inside");
  await app.press("Restore shoals");
  await inSidebar("shoals");
  expect(app.server.asked("projects.remove").at(-1)).toEqual({ projectId: "project of shoals", children: "remove" });
});

it("says at an old link that it was deleted, and restores it from there", async () => {
  app.say("wrecks", "idle", [user("What lies there?"), agent("Two ships")]);
  await remove("wrecks");
  await notInSidebar("wrecks");
  goTo("/threads/wrecks");
  await app.sees("The project “wrecks” was deleted");
  await app.press("Restore");
  await app.comesTo("wrecks");
  await app.sees("Two ships");
  expect(app.server.asked("projects.restore").at(-1)).toEqual({ projectId: "project of wrecks" });
});

it("says in the dialog that a project wasn't deleted while the server is still away", async () => {
  const later = window.setTimeout.bind(window);
  // The half minute for which a request waits for a connection is over at once.
  vi.stubGlobal("setTimeout", (run: () => void, after = 0) => later(run, after === 30_000 ? 10 : after));
  app.server.isAway = true;
  app.server.lose();
  await remove("charts");
  await app.until("why not", () => dialog()?.textContent.includes("Loft's server isn't responding") === true);
  expect(app.besides("Settle charts")).toBeDefined();
});

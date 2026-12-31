import { agent, allHere, openApp, user } from "./app.ts";

import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides", "charts"]);
  for (const name of ["tides", "charts"]) {
    app.say(name, "idle", [user("First."), agent("Answer.")]);
  }
});
const entries = () => [...document.querySelectorAll("[role=menuitem]")].map(({ textContent }) => textContent);
const openMenuOf = async (title: string) => {
  const tab = allHere("main [role=tab]").find((one) => one.textContent.includes(title));
  flushSync(() => {
    tab
      ?.querySelector("[data-tab-menu]")
      ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
  });
  await app.until(`the menu of ${title}`, () => entries().length > 0);
};

it("offers it only to a thread that has others beside it", async () => {
  await app.open("charts");
  await openMenuOf("charts");
  expect(entries()).not.toContain("Give it its own files…");
  app.key("Escape", { on: document.querySelector("[role=menu]") });
  await app.until("no menu", () => entries().length === 0);
});

it("says what it means, makes it, and leaves no tab of it in the project that it was in", async () => {
  await app.open("tides");
  app.fork("tides");
  await app.until("both threads", () => app.tabs().some((title) => title.includes("Fork of tides")));
  await openMenuOf("Fork of tides");
  await app.press("Give it its own files…");
  await app.until("the question", app.asksSomething);
  const said = document.body.textContent;
  expect(said).toContain("The 2 files of “tides” are copied.");
  expect(said).toContain("no longer reaches the other threads of “tides”");
  expect(app.server.asked("threads.makeProject")).toEqual([]);
  await app.press("Give it its own files");
  await app.until("its own project", () => app.tabs().length === 1 && (app.tabs()[0] ?? "").includes("Fork of tides"));
  await app.open("tides");
  await app.until("the thread that stayed", () => app.tabs().some((title) => title.startsWith("tides")));
  expect(app.tabs().filter((title) => title.includes("Fork of tides"))).toEqual([]);
});

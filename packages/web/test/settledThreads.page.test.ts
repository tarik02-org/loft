import { agent, allHere, oneHere, openApp, user } from "./app.ts";

import { offerOf } from "@loft/client/commands/offers";
import { ProjectId } from "@loft/domain/Project";
import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

// Threads that a person has settled stay settled, and those that are open stay open, until somebody means them.

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  const names = ["one", "two", "three", "four"];
  app = await openApp(names);
  for (const name of names) {
    app.say(name, "idle", [user("First."), agent("Answer.")]);
  }
});
const entries = () => [...document.querySelectorAll("[role=menuitem]")].map(({ textContent }) => textContent);
const entriesOf = async (title: string) => {
  const tab = allHere("main [role=tab]").find((one) => one.textContent.includes(title));
  flushSync(() => {
    tab
      ?.querySelector("[data-tab-menu]")
      ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
  });
  await app.until(`the menu of ${title}`, () => entries().length > 0);
  const found = entries();
  app.key("Escape", { on: document.querySelector("[role=menu]") });
  await app.until("no menu", () => entries().length === 0);
  return found;
};

it("goes past a project whose threads are all settled, and opens none of them", async () => {
  await app.open("one");
  await app.until("the sidebar", () => app.besides("Settle two") !== undefined);
  app.close("two");
  await app.until("a row that leads to its project", () => {
    const link = app.besides("Settle two")?.closest(".group\\/row")?.querySelector("a");
    return link?.pathname.startsWith("/projects/") === true;
  });
  const inOrder = [...document.querySelectorAll("nav[aria-label=Projects] button[aria-label^=Settle]")].map(
    (button) => button.getAttribute("aria-label")?.replace("Settle ", "") ?? "",
  );
  // From the one before it, or from the one after it where it is the first.
  const at = inOrder.indexOf("two");
  await app.open(inOrder[at === 0 ? 1 : at - 1] ?? "");
  const command = at === 0 ? "thread.previous" : "thread.next";
  await app.until("a way there", () => offerOf(command, false) !== undefined);
  offerOf(command, false)?.run();
  await app.until("the project", () => decodeURI(window.location.pathname) === "/projects/project of two");
  expect(app.server.asked("threads.update")).toEqual([]);
});

it("offers to close the other threads only at a thread", async () => {
  app.fork("one");
  await app.open("one");
  await app.until("its row", () => app.besides("Fork of one") !== undefined);
  app.besides("Fork of one")?.click();
  await app.comesTo("Fork of one");
  window.history.pushState(null, "", "/projects/project of one?draft=true");
  await app.until("a tab that is none", () => app.tabs().includes("New thread"));
  expect(await entriesOf("New thread")).not.toContain("Close other threads");
  expect(await entriesOf("Fork of one")).toContain("Close other threads");
});

const line = () => oneHere("[data-waits-line]")?.textContent;
const updates = () => app.server.asked("threads.update").filter(({ settled }) => settled !== undefined);
const ofProjects = () => app.server.asked("projects.update").filter(({ settled }) => settled !== undefined);

it("only hides a thread whose tab is closed, which stays in the sidebar and comes back from there", async () => {
  app.fork("four");
  await app.open("four");
  await app.until("its row", () => app.besides("Fork of four") !== undefined);
  // It was there before anybody came, so it has no tab yet.
  expect(app.tabs()).toEqual(["four"]);
  app.besides("Fork of four")?.click();
  await app.comesTo("Fork of four");
  const close = async (title: string) => {
    allHere("main button")
      .find((one) => one.getAttribute("aria-label") === `Close ${title}`)
      ?.click();
    await app.until(`no tab of ${title}`, () => !app.tabs().includes(title));
  };
  await close("Fork of four");
  // Another project, and back.
  await app.open("three");
  await app.open("four");
  expect(app.tabs()).toEqual(["four"]);
  app.besides("Fork of four")?.click();
  await app.comesTo("Fork of four");
  expect(app.tabs()).toHaveLength(2);
  expect(updates()).toEqual([]);
});

const toasts = () => [...document.querySelectorAll("[role=region] [role=dialog], [role=region] [role=alertdialog]")];
const undo = async (says: string) => {
  const found = () => toasts().find((one) => one.textContent.includes(says));
  await app.until(says, () => found() !== undefined);
  [...(found()?.querySelectorAll("button") ?? [])].find(({ textContent }) => textContent === "Undo")?.click();
};
it("settles a thread by its command, puts it behind one line in the sidebar, and takes that back", async () => {
  app.know("swell", { projectId: ProjectId.make("project of four") });
  app.besides("Fork of four")?.click();
  await app.comesTo("Fork of four");
  await app.until("the new one", () => app.besides("swell") !== undefined);
  expect(app.besides("1 settled")).toBeUndefined();
  offerOf("thread.close", false)?.run();
  await app.until("the line", () => app.besides("1 settled") !== undefined);
  // The person is still in it, so it has a row and its tab.
  expect(app.besides("Fork of four")).toBeDefined();
  expect(app.tabs()).toContain("Fork of four");
  await undo("Settled: Fork of four");
  await app.until("no line", () => app.besides("1 settled") === undefined);
  expect(updates()).toEqual([
    { threadId: "fork-of-four", settled: true },
    { threadId: "fork-of-four", settled: false },
  ]);
  expect(ofProjects()).toEqual([]);
});

it("settles the project with a thread that has no other beside it", async () => {
  await app.open("three");
  offerOf("thread.close", false)?.run();
  await undo("Settled: three");
  await app.until("it open again", () => app.besides("Settle three") !== undefined && line() === undefined);
  expect(ofProjects()).toEqual([
    { projectId: "project of three", settled: true },
    { projectId: "project of three", settled: false },
  ]);
});

it("leaves a settled thread settled that somebody only reads, and says so", async () => {
  app.close("three");
  const before = updates().length;
  await app.open("three");
  await app.sees("Answer.");
  await app.until("a word of it", () => line() === "SettledReopen");
  // To another one and back, which was a visit of its own.
  await app.open("one");
  await app.open("three");
  await app.until("the same", () => line() === "SettledReopen");
  expect(updates()).toHaveLength(before);
});

it("opens it again as somebody says so there, and its tab stays", async () => {
  await app.open("three");
  await app.press("Reopen");
  await app.until("no word of it", () => line() === undefined);
  expect(updates().at(-1)).toEqual({ threadId: "three", settled: false });
  expect(app.tabs().filter((title) => title.includes("three"))).toHaveLength(1);
  expect(window.location.pathname).toBe("/threads/three");
});

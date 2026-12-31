import { agent, allHere, oneHere, openApp, user } from "./app.ts";

import { offerOf } from "@loft/client/commands/offers";
import { namingNow } from "@loft/client/finding/renaming";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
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
/** The button before the first tab, and what it opens. */
const head = (project: string) =>
  allHere("main button").find((one) => one.getAttribute("aria-label") === `All threads of ${project}`);
const threadsIn = () => document.querySelector("nav[aria-label^='Threads of']");
const rowIn = (name: string) =>
  [...(threadsIn()?.querySelectorAll<HTMLElement>("button") ?? [])].find(
    ({ textContent }) => textContent.replace(/(now|\d+\w)$/u, "") === name,
  );
const openList = async (project: string) => {
  await app.until(`the button of ${project}`, () => head(project) !== undefined);
  head(project)?.click();
  await app.until("the list", () => threadsIn() !== null);
};
const goIn = async (project: string, name: string) => {
  await openList(project);
  await app.until(name, () => rowIn(name) !== undefined);
  rowIn(name)?.click();
  await app.comesTo(name);
  await app.until("no list", () => threadsIn() === null);
};

it("goes to a thread that is settled, and leaves it so", async () => {
  await app.open("one");
  await app.until("the sidebar", () => app.besides("Settle two") !== undefined);
  app.close("two");
  const inOrder = [...document.querySelectorAll("nav[aria-label=Projects] button[aria-label^=Settle]")].map(
    (button) => button.getAttribute("aria-label")?.replace("Settle ", "") ?? "",
  );
  // From the one before it, or from the one after it where it is the first.
  const at = inOrder.indexOf("two");
  await app.open(inOrder[at === 0 ? 1 : at - 1] ?? "");
  const command = at === 0 ? "thread.previous" : "thread.next";
  await app.until("a way there", () => offerOf(command, false) !== undefined);
  offerOf(command, false)?.run();
  await app.comesTo("two");
  expect(app.server.asked("threads.update")).toEqual([]);
});

const line = () => oneHere("[data-waits-line]")?.textContent;
const updates = () => app.server.asked("threads.update").filter(({ settled }) => settled !== undefined);
const ofProjects = () => app.server.asked("projects.update").filter(({ settled }) => settled !== undefined);

it("only hides a thread whose tab is closed, which stays in the list of its project and comes back from there", async () => {
  app.fork("four");
  await app.open("four");
  await app.until("the button", () => head("four") !== undefined);
  // It was there before anybody came, so it has no tab yet, and no row beside its project.
  expect(app.tabs()).toEqual(["four"]);
  expect(app.besides("Fork of four")).toBeUndefined();
  await goIn("four", "Fork of four");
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
  await goIn("four", "Fork of four");
  expect(app.tabs()).toHaveLength(2);
  expect(updates()).toEqual([]);
});

const toasts = () => [...document.querySelectorAll("[role=region] [role=dialog], [role=region] [role=alertdialog]")];
const undo = async (says: string) => {
  const found = () => toasts().find((one) => one.textContent.includes(says));
  await app.until(says, () => found() !== undefined);
  [...(found()?.querySelectorAll("button") ?? [])].find(({ textContent }) => textContent === "Undo")?.click();
};
it("settles a thread by its command, puts it behind one line in the list of its project, and takes that back", async () => {
  app.know("swell", { projectId: ProjectId.make("project of four") });
  await app.comesTo("Fork of four");
  await openList("four");
  await app.until("the new one", () => rowIn("swell") !== undefined);
  expect(rowIn("1 settled")).toBeUndefined();
  offerOf("thread.close", false)?.run();
  await app.until("the line", () => rowIn("1 settled") !== undefined);
  // The person is still in it, so it has its tab.
  expect(app.tabs()).toContain("Fork of four");
  await undo("Settled: Fork of four");
  await app.until("no line", () => rowIn("1 settled") === undefined);
  expect(updates()).toEqual([
    { threadId: "fork-of-four", settled: true },
    { threadId: "fork-of-four", settled: false },
  ]);
  expect(ofProjects()).toEqual([]);
});

it("leads from the row of a project to where the person was in it", async () => {
  await app.open("one");
  const row = [...document.querySelectorAll<HTMLElement>("nav[aria-label=Projects] a")].find(({ textContent }) =>
    textContent.startsWith("four"),
  );
  row?.click();
  await app.comesTo("Fork of four");
  expect(app.tabs()).toEqual(["four", "Fork of four"]);
});

const field = () => document.querySelector("nav[aria-label=Projects] input[aria-label=Name]");
it("asks for the name of a new project only until the person goes elsewhere", async () => {
  await goIn("four", "swell");
  await app.until("its address", () => window.location.pathname === "/threads/swell");
  namingNow.setState({ id: ProjectId.make("project of four"), at: ThreadId.make("swell") });
  await app.until("the field", () => field() !== null);
  await app.open("one");
  await app.until("no field", () => field() === null);
  window.history.pushState(null, "", "/threads/swell");
  await app.comesTo("swell");
  expect(field()).toBeNull();
});

it("settles the project with a thread that has no other beside it", async () => {
  await app.open("three");
  offerOf("thread.settle", false)?.run();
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

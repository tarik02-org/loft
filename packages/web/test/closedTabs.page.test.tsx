import { agent, allHere, openApp, user } from "./app.ts";
import { leave, openAgain, partFromOthers } from "./closed.ts";
import { coding } from "./runningPlugin.ts";
import { Refused } from "./standInServer.ts";

import { fileDraftName } from "@loft/client/files/editing";
import { offerOf } from "@loft/client/commands/offers";
import { EnvironmentId, EnvironmentUnavailable } from "@loft/domain/Environment";
import { PluginId } from "@loft/domain/Plugin";
import { ProjectId } from "@loft/domain/Project";
import * as Terminal from "@loft/domain/Terminal";
import { tabOf } from "@loft/plugin/client/Tab";
import { draftAt } from "@loft/plugin/host/viewValues";
import { TabKinds, makeTab } from "@loft/plugin/web/Tab";
import { OWN_KEYS } from "@loft/plugin/web/ownKeys";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { WavesIcon } from "lucide-react";
import { flushSync } from "react-dom";
import { beforeAll, expect, it, vi } from "vite-plus/test";

// Tabs that a person has closed, and wants back.

const TIDES = PluginId.make("tides");
const kindOf = (name: string) => tabOf({ plugin: TIDES, name, params: Schema.Struct({ at: Schema.String }) });
const plain = (name: string) =>
  makeTab(kindOf(name), {
    render: ({ params }) => <p>{`${name} at ${params.at}`}</p>,
    Label: ({ params, children }) => children({ title: `${name} ${params.at}`, icon: null }),
    entry: { title: name, icon: WavesIcon, params: { at: "six" } },
  });
const PAGE = kindOf("Page");
const page = makeTab(PAGE, {
  render: ({ params }) => <p>{`Page at ${params.at}`}</p>,
  Label: ({ params, children }) => children({ title: `Page ${params.at}`, icon: null }),
  entry: { title: "Page", icon: WavesIcon, params: { at: "six" } },
  comesBack: ({ at }) => Effect.succeed(PAGE.at({ at: `after ${at}` })),
});
const GONE = kindOf("Gone");
const gone = makeTab(GONE, {
  render: () => <p>Only once</p>,
  Label: ({ children }) => children({ title: "Gone", icon: null }),
  entry: { title: "Gone", icon: WavesIcon, params: { at: "six" } },
  comesBack: () => Effect.undefined,
});
const screen = makeTab(kindOf("Screen"), {
  render: () => <input aria-label="Screen" {...OWN_KEYS} />,
  Label: ({ params, children }) => children({ title: `Screen ${params.at}`, icon: null }),
  entry: { title: "Screen", icon: WavesIcon, params: { at: "six" } },
});
vi.mock("virtual:plugin-sources", () => {
  const plugin = WebPlugin.make({
    id: TIDES,
    name: "Tides",
    description: "When it is high water.",
    layer: TabKinds.add(plain("Chart"), plain("Log"), plain("Map"), page, gone, screen),
  });
  return { sources: { tides: () => Promise.resolve({ default: plugin }) } };
});

const NAMES = ["ebb", "flow", "calm", "swell", "drift", "ripple", "surge"];
type App = Awaited<ReturnType<typeof openApp>>;
let app: App;
beforeAll(async () => {
  app = await openApp(NAMES, (server) => {
    server.answer("plugins.watch", () => [[{ ...coding, id: TIDES, name: "Tides" }]]);
  });
  for (const name of NAMES) {
    app.say(name, "idle", [user("First."), agent("Answer.")]);
  }
});

const strips = () =>
  allHere("main .dv-tabs-container")
    .map((strip) => [...strip.querySelectorAll("[role=tab]")].map((tab) => tab.textContent))
    .filter((strip) => strip.length > 0);
const inFront = () => allHere("main [role=tab][aria-selected=true]").map((tab) => tab.textContent);
const tabCalled = (title: string) => allHere("main [role=tab]").find((one) => one.textContent === title);
const goTo = async (title: string) => {
  tabCalled(title)?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
  await app.until(`${title} in front`, () => inFront().includes(title));
};
const add = async (name: string, title: string) => {
  const plus = allHere('main [aria-label="New tab"]').at(-1);
  flushSync(() => plus?.click());
  await app.press(name);
  await app.until(`the tab ${title}`, () => tabCalled(title) !== undefined);
};
const hasShell = () => tabCalled("Shell") !== undefined;
const entry = () => allHere("[role=menuitem]").find((one) => one.textContent.startsWith("Reopen closed tab"));
const close = async (title: string) => {
  await goTo(title);
  const before = tabCalled(title);
  offerOf("tab.close", false)?.run();
  await app.until(`no ${title}`, () => before?.isConnected === false);
};
const reopen = () => app.key("T", { code: "KeyT", ctrlKey: true, shiftKey: true });
const digit = (place: number) => app.key(`${place}`, { code: `Digit${place}`, ctrlKey: true });
const next = () => app.key("Tab", { code: "Tab", ctrlKey: true });

it("brings back what was closed last, and before that, each at its place", async () => {
  await app.open("ebb");
  await add("Chart", "Chart six");
  await add("Log", "Log six");
  await add("Map", "Map six");
  const before = strips();
  await close("Log six");
  await close("Chart six");
  expect(reopen()).toBe(true);
  await app.until("the chart", () => inFront().includes("Chart six"));
  expect(tabCalled("Log six")).toBeUndefined();
  reopen();
  await app.until("the log", () => inFront().includes("Log six"));
  expect(strips()).toEqual(before);
  // Nothing is left, and the key is for whoever else wants it.
  expect(offerOf("tab.reopen", false)).toBeUndefined();
});

it("goes on from a tab that needs all other keys", async () => {
  await app.open("flow");
  await add("Screen", "Screen six");
  await app.until("the focus in it", () => {
    allHere("[data-keys=own]")[0]?.focus();
    return document.activeElement?.getAttribute("aria-label") === "Screen";
  });
  expect(app.key("p", { code: "KeyP", ctrlKey: true })).toBe(false);
  expect(next()).toBe(true);
  await app.comesTo("flow");
  await close("Screen six");
  // With no other tab, it is not typed into what has the focus.
  app.focusMessage();
  const field = document.activeElement;
  expect(next()).toBe(true);
  expect(digit(1)).toBe(true);
  expect(inFront()).toEqual(["flow"]);
  expect(document.activeElement).toBe(field);
});

it("opens it where its kind does if its part of the screen is gone", async () => {
  await app.open("flow");
  offerOf("files.toggle", false)?.run();
  await app.until("two parts", () => strips().length === 2);
  const before = strips();
  await close("Files");
  await app.until("one part less", () => strips().length === 1);
  reopen();
  await app.until("the files", () => inFront().includes("Files"));
  expect(strips()).toEqual(before);
});

it("passes over what ends with its tab, and takes what a plugin has in the place of its own", async () => {
  await app.open("calm");
  await add("Chart", "Chart six");
  await add("Page", "Page six");
  await add("Gone", "Gone");
  await close("Chart six");
  await close("Page six");
  await close("Gone");
  reopen();
  await app.until("the page", () => inFront().includes("Page after six"));
  reopen();
  await app.until("the chart", () => inFront().includes("Chart six"));
  expect(tabCalled("Gone")).toBeUndefined();
});

it("shows a draft with what was written", async () => {
  await app.open("calm");
  window.history.pushState(null, "", "/projects/project of calm?draft=true");
  await app.until("a new thread", () => inFront().includes("New thread"));
  app.focusMessage();
  await app.write("High water");
  await app.until("its title", () => inFront().includes("High water"));
  await close("High water");
  reopen();
  await app.until("the draft", () => inFront().includes("High water"));
  await app.until("its text", () => app.written() !== "");
  expect(app.written()).toBe("High water");
});

const shellCalled = (title: string): Terminal.Terminal => ({
  id: Terminal.TerminalId.make(title),
  environmentId: EnvironmentId.make("box"),
  projectId: ProjectId.make("project of calm"),
  threadId: null,
  callId: null,
  title,
  state: "running",
  exitCode: null,
});

it("passes over a shell, which has ended with its tab", async () => {
  app.server.answer("terminals.shells", () => [shellCalled("Shell")]);
  app.server.answer("terminals.close", () => undefined);
  await app.open("calm");
  await close("Chart six");
  app.server.tell("changes.watch", [["shells"]]);
  await app.until("a way to the shell", () => offerOf("terminal.toggle", false) !== undefined);
  offerOf("terminal.toggle", false)?.run();
  await app.until("the shell", hasShell);
  await close("Shell");
  reopen();
  await app.until("the chart", () => inFront().includes("Chart six"));
  expect(hasShell()).toBe(false);
});

it("closes those on one side, the others or all, and brings back together what went with one press", async () => {
  await app.open("ripple");
  await add("Chart", "Chart six");
  await add("Log", "Log six");
  await add("Map", "Map six");
  const all = [["ripple", "Chart six", "Log six", "Map six"]];
  expect(strips()).toEqual(all);
  const goesAndComes = async (id: string, left: ReadonlyArray<ReadonlyArray<string>>) => {
    offerOf(id, false)?.run();
    expect(strips()).toEqual(left);
    reopen();
    await app.until("all of them", () => strips()[0]?.length === 4);
    expect(strips()).toEqual(all);
  };
  await goTo("Chart six");
  await goesAndComes("tab.closeRight", [["ripple", "Chart six"]]);
  await goTo("Log six");
  await goesAndComes("tab.closeLeft", [["Log six", "Map six"]]);
  await goTo("Chart six");
  await goesAndComes("tab.closeOthers", [["Chart six"]]);
  await goesAndComes("tab.closeAll", []);
  await goTo("ripple");
  expect(offerOf("tab.closeLeft", false)).toBeUndefined();
  await close("Log six");
  offerOf("tab.closeOthers", false)?.run();
  expect(strips()).toEqual([["ripple"]]);
  // With one alone there is nothing that its own "Close" would not do.
  expect(offerOf("tab.closeAll", false)).toBeUndefined();
});

it("leaves a terminal at work and a file that is not saved, and says so once", async () => {
  const shells: Array<Terminal.Terminal> = [];
  app.server.answer("terminals.shells", () => shells);
  app.server.answer("terminals.atWork", ({ terminalId }) => {
    if (terminalId === "Nobody knows") {
      throw new Refused(
        new EnvironmentUnavailable({ environment: "box", reason: { _tag: "Unreachable" }, detail: "no route" }),
      );
    }
    return terminalId === "At work";
  });
  const closed = app.server.asked("terminals.close").length;
  await app.open("surge");
  for (const title of ["At rest", "At work", "Nobody knows"]) {
    shells.push(shellCalled(title));
    app.server.tell("changes.watch", [["shells"]]);
    await app.until("a way to it", () => offerOf("terminal.toggle", false) !== undefined);
    await add(title, title);
  }
  // With them is a file with something that is not saved.
  const file = { place: null, path: "note.txt" };
  const draft = { ...draftAt(fileDraftName(file)), value: JSON.stringify({ text: "High water", before: "1" }) };
  const tab = { id: "file:shared/note.txt", component: "file", params: file, group: "1", index: 1, area: "main" };
  const closedBefore = { tab: "", key: "closedTabs", value: JSON.stringify([[tab]]) };
  app.server.tell(
    "views.watch",
    [{ isAll: false, at: 1000, values: [draft, closedBefore] }],
    ({ owner }) => owner === "project of surge",
  );
  await app.until("the file among those that were closed", () => offerOf("tab.reopen", false) !== undefined);
  reopen();
  await app.until("the file", () => strips()[0]?.some((title) => title.includes("note.txt")) === true);
  await goTo("At rest");
  offerOf("tab.closeAll", false)?.run();
  await app.until("a word of what stays", () =>
    document.body.textContent.includes("Kept 3: a file that isn't saved, 2 terminals at work"),
  );
  expect(strips()).toEqual([[expect.stringContaining("note.txt"), "At work", "Nobody knows"]]);
  expect(app.server.asked("terminals.close").slice(closed)).toEqual([{ terminalId: "At rest" }]);
});

it("shows a thread again whose tab was closed, and says nothing of that to the server", async () => {
  await app.open("swell");
  app.fork("swell");
  await app.until("both threads", () => tabCalled("Fork of swell") !== undefined);
  const before = strips();
  const asked = app.server.asked("threads.update").length;
  await close("swell");
  reopen();
  await app.comesTo("swell");
  expect(strips()).toEqual(before);
  // One that was settled is only read, and stays so.
  app.close("fork-of-swell");
  await app.until("its tab to go", () => tabCalled("Fork of swell") === undefined);
  window.history.pushState(null, "", "/threads/fork-of-swell");
  await app.comesTo("Fork of swell");
  await close("Fork of swell");
  reopen();
  await app.comesTo("Fork of swell");
  expect(app.server.asked("threads.update").slice(asked)).toEqual([]);
});

it("goes through the tabs from the message field and from the sidebar, in the part the person was in", async () => {
  await app.open("drift");
  app.fork("drift");
  await app.until("another thread", () => tabCalled("Fork of drift") !== undefined);
  await app.comesTo("drift");
  app.focusMessage();
  // It comes up beside the thread, and the person writes on.
  offerOf("files.toggle", false)?.run();
  await app.until("another part", () => strips().length === 2);
  const comesTo = (title: string) => app.until(`${title} in front`, () => inFront()[0] === title);
  expect(document.activeElement?.getAttribute("contenteditable")).toBe("true");
  expect(next()).toBe(true);
  await comesTo("Fork of drift");
  app.besides("Settle drift")?.focus();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Settle drift");
  expect(next()).toBe(true);
  await comesTo("drift");
  // The other part of the screen stays as it was.
  expect(inFront()).toEqual(["drift", "Files"]);
  digit(2);
  await comesTo("Fork of drift");
  digit(1);
  await comesTo("drift");
  digit(9);
  await comesTo("Fork of drift");
  // There is none, and it is not left to a browser.
  expect(digit(5)).toBe(true);
  expect(inFront()).toEqual(["Fork of drift", "Files"]);
});

it("is there in the menu of a tab, and after the page was loaded again", async () => {
  await app.open("ebb");
  await close("Map six");
  const kept = () =>
    app.server
      .asked("views.save", ({ owner }) => owner === "project of ebb")
      .flatMap(({ owner, values }) => values.map((value) => ({ owner, value })))
      .findLast(({ value: { key, value } }) => key === "closedTabs" && value?.includes("Map") === true);
  await app.until("it to be kept", () => kept() !== undefined);
  const last = kept();
  leave();
  await partFromOthers();
  app = await openAgain(NAMES, (server) => {
    server.answer("plugins.watch", () => [[{ ...coding, id: TIDES, name: "Tides" }]]);
    server.answer("views.watch", ({ owner }) => [
      { isAll: true, at: 1000, values: last?.owner === owner ? [last.value] : [] },
    ]);
  });
  await app.open("ebb");
  // By then the plugin runs.
  await add("Chart", "Chart six");
  expect(tabCalled("Map six")).toBeUndefined();
  const menu = tabCalled("ebb")?.querySelector("[data-tab-menu]");
  flushSync(() => menu?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  await app.until("the entry", () => entry() !== undefined);
  entry()?.click();
  await app.until("the map", () => inFront().includes("Map six"));
});

import { ModelId } from "@loft/domain/Model";
import { PluginId } from "@loft/domain/Plugin";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { ProblemRpcs } from "@loft/plugin-problems/ProblemRpcs";
import { ProblemId, ReportId } from "@loft/plugin-problems/Problem";
import type { Problem, ProblemLine } from "@loft/plugin-problems/Problem";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

import { openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

// What waits for the person has a number in the sidebar, in the zone that is shown, and is answered where it is read.

const zoneOf = (name: string): Zone => ({ id: ZoneId.make(name), name, isUsual: name === "home", settings: {} });
const [HOME, WORK] = [zoneOf("home"), zoneOf("work")];
const line = (name: string, more: Partial<ProblemLine> = {}): ProblemLine => ({
  id: ProblemId.make(name),
  zoneId: HOME.id,
  title: `No ${name}`,
  state: "open",
  answer: null,
  isByAgent: false,
  workThreadId: null,
  firstAt: 1,
  lastAt: 1,
  severity: "blocked",
  tool: null,
  count: 1,
  ...more,
});
let lines = [
  line("browser"),
  line("memory", { lastAt: 2, count: 3 }),
  line("network", { zoneId: WORK.id }),
  line("linter", { state: "done" }),
  line("sandbox", { answer: "nimbus is back", isByAgent: true }),
];
const problem = ({ severity: _severity, tool: _tool, count: _count, ...rest }: ProblemLine): Problem => ({
  ...rest,
  waiting: 2,
  reports: [
    {
      id: ReportId.make("one"),
      threadId: null,
      projectId: null,
      place: null,
      severity: "blocked",
      wanted: "Run the linter",
      happened: "<b>It said no</b>",
      instead: null,
      wouldHelp: null,
      tool: null,
      plugin: null,
      environments: [],
      model: ModelId.make("demo/echo"),
      harness: null,
      loft: "dev",
      at: 1,
    },
  ],
});
const answered: Array<object> = [];

const app = await openApp(["harbor"], (server) => {
  server.answer("zones.list", () => [HOME, WORK]);
  server.answer("plugins.watch", () => [[{ ...coding, id: PluginId.make("problems"), name: "Problems" }]]);
  server.answerFor("problems", ProblemRpcs, {
    list: () => lines,
    get: ({ problemId }) => problem(lines.find(({ id }) => id === problemId) ?? line(problemId)),
    answer: (said) => {
      answered.push(said);
      lines = lines.map((one) => (one.id === said.problemId ? line("memory", { state: said.state }) : one));
      return 2;
    },
  });
});

const PAGES = "nav[aria-label=Pages]";
const inSidebar = (name: string) =>
  [...document.querySelectorAll<HTMLElement>(`${PAGES} a, ${PAGES} button`)].find(({ textContent }) =>
    textContent.startsWith(name),
  );
const says = (name: string) => inSidebar(name)?.textContent;
const showZone = async (name: string) => {
  flushSync(() => {
    document.querySelector<HTMLElement>("[data-app-sidebar] [aria-label^='Zone: ']")?.click();
  });
  const zone = () =>
    [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")].find(({ textContent }) =>
      textContent.startsWith(name),
    );
  await app.until("the zones", () => zone() !== undefined);
  zone()?.click();
};
const dialog = () => [...document.querySelectorAll("[role=dialog]")].at(-1);
const words = () => dialog()?.textContent ?? "";
const inDialog = (which: string, name: string) =>
  [...(dialog()?.querySelectorAll<HTMLElement>(which) ?? [])].find(({ textContent }) => textContent === name);

it("is behind “Show more”, which says what waits there, and only of the zone that is shown", async () => {
  await app.open("harbor");
  await app.until("all", () => says("Show more")?.includes("3 waiting for you") === true);
  expect(inSidebar("Problems")).toBeUndefined();
  await showZone("work");
  await app.until("one zone", () => says("Show more")?.includes("1 waiting for you") === true);
  await showZone("home");
  await app.until("the other", () => says("Show more")?.includes("2 waiting for you") === true);
});

it("is where its old link leads, and has one less there once the person has answered", async () => {
  window.history.pushState(null, "", "/threads/harbor?settings=problems");
  await app.until("the page", () => document.querySelector("main h1")?.textContent === "Problems");
  expect(window.location.pathname).toBe("/pages/problems");
  // The thread of the link is in neither zone, so all are shown again.
  await app.until("its row", () => says("Problems")?.includes("3 waiting for you") === true);
  await app.press("No memory");
  await app.until("the report", () => words().includes("Run the linter"));
  expect(words()).toContain("2 blocked threads will continue with it.");
  // An agent wrote it, so it is no more than text.
  expect(words()).toContain("<b>It said no</b>");
  inDialog("[role=radio]", "Done")?.click();
  inDialog("button", "Save")?.click();
  await app.until("one less", () => says("Problems")?.includes("2 waiting for you") === true);
  expect(answered).toEqual([{ problemId: "memory", state: "done", answer: "" }]);
});

it("says where an agent has answered in the person's place, and only there", async () => {
  await app.press("No sandbox");
  await app.until("the answer of an agent", () => words().includes("An agent has answered this."));
  inDialog("button", "Cancel")?.click();
  await app.press("No browser");
  await app.until("one that nobody has answered", () => words().includes("No browser"));
  expect(words()).not.toContain("An agent has answered");
});

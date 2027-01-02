import { PluginTopic } from "@loft/domain/Change";
import { ModelId } from "@loft/domain/Model";
import { PluginId } from "@loft/domain/Plugin";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { ProblemRpcs } from "@loft/plugin-problems/ProblemRpcs";
import { CommentId, ProblemId, ReportId } from "@loft/plugin-problems/Problem";
import type { Problem, ProblemComment, ProblemLine } from "@loft/plugin-problems/Problem";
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
  severity: "slowed",
  blocked: [],
  tool: null,
  links: [],
  count: 1,
  reports: [],
  ...more,
});
const PULL = "https://github.com/team/loft/pull/42";

let lines = [
  line("older"),
  line("memory", { lastAt: 2, count: 3, severity: "blocked", blocked: [ThreadId.make("harbor")] }),
  line("linter", { title: "Build failed", state: "done", answer: "Upgrade TypeScript", links: [PULL] }),
  line("sandbox", { answer: "nimbus is back", isByAgent: true }),
];

let comments: ProblemComment[] = [
  {
    id: CommentId.make("agent"),
    text: "I found a way",
    byAgent: true,
    threadId: ThreadId.make("harbor"),
    createdAt: 1,
    updatedAt: 1,
  },
];

const problem = ({ tool: _tool, count, reports: _reports, ...rest }: ProblemLine): Problem => ({
  ...rest,
  waiting: 2,
  comments: rest.id === "sandbox" ? comments : [],
  reports: Array.from({ length: count }, (_, index) => ({
    id: ReportId.make(String(index)),
    threadId: null,
    projectId: null,
    place: null,
    severity: "blocked",
    wanted: index === 0 ? "Run the linter" : "Read the logs",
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
  })),
});
const answered: Array<object> = [];

const app = await openApp(["harbor"], (server) => {
  server.answer("zones.list", () => [HOME, WORK]);
  server.answer("plugins.watch", () => [[{ ...coding, id: PluginId.make("problems"), name: "Problems" }]]);
  server.answerFor("problems", ProblemRpcs, {
    list: () => lines,
    get: ({ problemId }) => problem(lines.find(({ id }) => id === problemId) ?? line(problemId)),
    update: ({ problemId, addLink, removeLink, ...changes }) => {
      lines = lines.map((one) =>
        one.id === problemId
          ? {
              ...one,
              ...changes,
              links: addLink === PULL ? [...one.links, PULL] : one.links.filter((url) => url !== removeLink),
            }
          : one,
      );
    },
    comment: ({ text, newId }) => {
      comments.push({
        id: CommentId.make(newId ?? crypto.randomUUID()),
        text,
        byAgent: false,
        threadId: null,
        createdAt: 2,
        updatedAt: 2,
      });
    },
    editComment: ({ commentId, text }) => {
      comments = comments.map((one) => (one.id === commentId ? { ...one, text, updatedAt: 3 } : one));
    },
    deleteComment: ({ commentId }) => {
      comments = comments.filter(({ id }) => id !== commentId);
    },
    deleteReport: ({ problemId, reportId }) => {
      lines = lines.map((one) => (one.id === problemId && reportId === "1" ? { ...one, count: 1 } : one));
    },
    deleteProblem: ({ problemId }) => {
      lines = lines.filter(({ id }) => id !== problemId);
    },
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
const list = () => document.querySelector("main")?.textContent ?? "";
const dialog = () => [...document.querySelectorAll("[role=dialog]")].at(-1);
const words = () => dialog()?.textContent ?? "";
const inDialog = (which: string, name: string) =>
  [...(dialog()?.querySelectorAll<HTMLElement>(which) ?? [])].find(({ textContent }) => textContent === name);

it("is behind “Show more”, which says what waits there, and only of the zone that is shown", async () => {
  app.enter("harbor", HOME.id);
  await app.open("harbor");
  await app.until(
    "only the blocked problem on first use",
    () => says("Show more")?.includes("1 waiting for you") === true,
  );

  lines = [
    ...lines,
    line("browser", { severity: "blocked", firstAt: 3, lastAt: 3 }),
    line("network", { zoneId: WORK.id, count: 2, firstAt: 4, lastAt: 4 }),
  ];
  app.server.tell("changes.watch", [[PluginTopic.make("problems/problems")]]);
  await app.until("all", () => says("Show more")?.includes("3 waiting for you") === true);
  expect(inSidebar("Problems")).toBeUndefined();
  await showZone("work");
  await app.until("one zone", () => says("Show more")?.includes("1 waiting for you") === true);
  await showZone("home");
  await app.until("the other", () => says("Show more")?.includes("2 waiting for you") === true);
});

it("has one less waiting once the person has answered", async () => {
  await showZone("All");
  window.history.pushState(null, "", "/pages/problems");
  await app.until("the page", () => document.querySelector("main h1")?.textContent === "Problems");
  expect(window.location.pathname).toBe("/pages/problems");
  await app.until(
    "only the blocked problem after opening",
    () => says("Problems")?.includes("1 waiting for you") === true,
  );
  await app.press("No memory");
  await app.until("the report", () => words().includes("Run the linter"));
  expect(words()).toContain("2 blocked threads will continue with it.");
  // An agent wrote it, so it is no more than text.
  expect(words()).toContain("<b>It said no</b>");
  inDialog("[role=radio]", "Done")?.click();
  inDialog("button", "Save answer")?.click();
  await app.until("none left", () => says("Problems") === "Problems");
  expect(answered).toEqual([{ problemId: "memory", state: "done", answer: "" }]);
});

it("searches within the selected status and returns to the same results after reopening", async () => {
  await app.until("back at the open problems", () => dialog() === undefined && !list().includes("No memory"));
  expect(list()).not.toContain("Build failed");

  await app.fill("Search problems", "Build");
  await app.until("no open match", () => list().includes("No results"));
  await app.press("Resolved 1");
  await app.press("Build failed");
  await app.press("Cancel");
  const search = await app.fill("Search problems", "LINTER typescript team/loft#42");
  search.focus();
  search.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Build failed");
  await app.press("Build failed");
  app.key("Escape");
  await app.until("back at the same result", () => dialog() === undefined && list().includes("Build failed"));

  await app.fill("Search problems", "memory");
  await app.press("No memory");
  await app.until("the answer", () => words().includes("Save answer"));
  inDialog("[role=radio]", "Open")?.click();
  inDialog("button", "Save answer")?.click();
  await app.until("no resolved matches", () => dialog() === undefined && list().includes("No results"));
  await app.press("All 1");
  expect(list()).toContain("No memory");
  expect(list()).not.toContain("No sandbox");
  await app.press("Clear search");
  await app.press("Open 5");

  window.history.pushState(null, "", "/pages/problems?row=linter");
  await app.until("the linked resolved problem", () => words().includes("Run the linter"));
  await app.press("Cancel");
  await app.until("the list", () => dialog() === undefined);
  window.history.pushState(null, "", "/pages/problems");
  await app.misses("Build failed");
  expect((await app.button("Open 5")).getAttribute("aria-pressed")).toBe("true");
});

it("says where an agent has answered in the person's place, and only there", async () => {
  await app.press("No sandbox");
  await app.until("the answer of an agent", () => words().includes("An agent has answered this."));
  inDialog("button", "Cancel")?.click();
  await app.press("No browser");
  await app.until("one that nobody has answered", () => words().includes("No browser"));
  expect(words()).not.toContain("An agent has answered");
  await app.press("Cancel");
});

it("updates the title, severity and links without sending the answer being written", async () => {
  await app.press("No browser");
  const draft = await app.fill("What you changed, or what agents should do instead", "Draft");
  await app.press("Edit problem");
  await app.fill("Title", "Browser won't start");
  await app.press("Slowed down");
  await app.press("Save");
  await app.until("the new title", () => words().includes("Browser won't start"));
  expect(words()).toContain("Slowed down");

  await app.press("Add link");
  await app.fill("Link", PULL);
  await app.press("Add");
  const link = `a[href="${PULL}"]`;
  await app.until("a link to the pull request", () => dialog()?.querySelector(link) instanceof HTMLAnchorElement);
  expect(document.querySelector(`main ${link}`)?.textContent).toContain("team/loft#42");

  await app.press("Remove link to team/loft#42");
  await app.until("no link", () => document.querySelector(link) === null);
  expect(answered).toHaveLength(2);
  expect(draft.isConnected).toBe(true);
  expect(draft.value).toBe("Draft");
  await app.press("Cancel");
});

it("shows who commented and where, and lets the person add, edit and delete a comment independently", async () => {
  await app.press("No sandbox");
  await app.until("the agent's comment", () => words().includes("I found a way"));
  const notes = () => dialog()?.querySelector("[aria-label=Comments]")?.textContent;
  expect(notes()).toContain("Agent");
  expect(inDialog("button", "harbor")).toBeDefined();

  await app.press("Add comment");
  await app.fill("Comment", "Still testing");
  await app.press("Add");
  await app.until("the comment", () => words().includes("Still testing"));
  expect(notes()).toContain("You");

  await app.press("Edit comment");
  await app.fill("Comment", "Tests passed");
  await app.press("Save");
  await app.until("the new text", () => words().includes("Tests passed"));
  expect(words()).not.toContain("Still testing");

  await app.press("Delete comment");
  await app.press("Delete");
  await app.until("back at the problem", () => words().includes("I found a way"));
  expect(words()).not.toContain("Tests passed");
  expect(dialog()?.querySelector("textarea")?.value).toBe("nimbus is back");
  expect(answered).toHaveLength(2);
  await app.press("Cancel");
});

it("keeps the last report and only deletes the whole problem after confirmation", async () => {
  await app.press("No network");
  await app.until("both reports", () => words().includes("Read the logs"));
  dialog()?.querySelector<HTMLElement>("[aria-label='Delete report']")?.click();
  await app.press("Delete");
  await app.until("one report", () => words().includes("Run the linter") && !words().includes("Read the logs"));
  expect(dialog()?.querySelector("[aria-label='Delete report']")).toBeNull();
  await app.press("Cancel");

  await app.press("More for No network");
  await app.press("Delete…");
  await app.press("Cancel");
  await app.press("More for No network");
  await app.press("Delete…");
  await app.press("Delete");
  await app.misses("No network");
});

it("uses the new title when starting work without reopening a renamed problem", async () => {
  await app.press("Browser won't start");
  await app.press("Edit problem");
  await app.fill("Title", "Browser crashed");
  await app.press("Save");
  await app.until("the updated title", () => words().includes("Browser crashed"));
  await app.press("Start a project…");
  await app.until("the task", () => words().includes("Task"));
  const task = words();
  await app.press("Cancel");
  expect(task).toContain("Browser crashed");
});

it("can stay with an unsaved answer when following a comment to its thread", async () => {
  await app.press("No sandbox");
  const draft = await app.fill("What you changed, or what agents should do instead", "Draft");
  inDialog("button", "harbor")?.click();
  await app.until("the question", () => words().includes("Save what you typed?"));
  inDialog("button", "Cancel")?.click();
  await app.until("the answer", () => words().includes("I found a way"));
  expect(draft.isConnected).toBe(true);
  expect(draft.value).toBe("Draft");
});

it("arrows wrap to the last problem in a long list", async () => {
  await app.press("Cancel");
  await app.until("back at the list", () => dialog() === undefined);
  lines = [...lines, ...Array.from({ length: 60 }, (_, i) => line(`sample-${i}`))];
  app.server.tell("changes.watch", [[PluginTopic.make("problems/problems")]]);
  await app.button("Open 64");
  const search = await app.fill("Search problems", "sample");
  search.focus();
  search.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
  expect(document.activeElement?.getAttribute("aria-label")).toBe("No sample-59");
});

import { CallId } from "@loft/domain/CallId";
import { PluginId } from "@loft/domain/Plugin";
import { ThreadId } from "@loft/domain/Thread";
import type { ToolResultItem } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { ProblemId, ReportId } from "@loft/plugin-problems/Problem";
import type { Problem, ProblemLine } from "@loft/plugin-problems/Problem";
import { ProblemGone, ProblemRpcs } from "@loft/plugin-problems/ProblemRpcs";
import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

import { agent, calls, openApp, user } from "./app.ts";
import { MODEL } from "./conversations.ts";
import { coding } from "./runningPlugin.ts";
import { Refused } from "./standInServer.ts";

// A problem that an agent reported stands in its thread, and goes from there into another message.

const ID = "5d0c7a1e-2f0b-4c57-9a43-0a4b6f0d1c11";
const TITLE = "No memory in sandboxes";
const line: ProblemLine = {
  id: ProblemId.make(ID),
  zoneId: ZoneId.make("personal"),
  title: TITLE,
  state: "done",
  answer: null,
  isByAgent: false,
  workThreadId: null,
  firstAt: 1,
  lastAt: 2,
  severity: "slowed",
  tool: null,
  links: [],
  blocked: [],
  count: 2,
  reports: [
    ReportId.make("aaaaaaaa-2f0b-4c57-9a43-0a4b6f0d1c11"),
    ReportId.make("bbbbbbbb-2f0b-4c57-9a43-0a4b6f0d1c11"),
  ],
};
const { tool: _tool, count: _count, reports, ...rest } = line;
const problem: Problem = {
  ...rest,
  waiting: 0,
  comments: [],
  reports: reports.map((id, index) => ({
    id,
    threadId: ThreadId.make("harbor"),
    projectId: null,
    place: null,
    severity: "slowed",
    wanted: "Run the linter",
    happened: index === 0 ? "Somebody else's words" : "It was killed the first time, too",
    instead: index === 0 ? null : "Ran it in two halves",
    wouldHelp: null,
    tool: null,
    plugin: null,
    environments: [],
    model: MODEL.id,
    harness: null,
    loft: "dev",
    at: index,
  })),
};

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["harbor", "pier"], (server) => {
    server.answer("plugins.watch", () => [[{ ...coding, id: PluginId.make("problems"), name: "Problems" }]]);
    server.answerFor("problems", ProblemRpcs, {
      list: () => [line],
      get: ({ problemId }) => {
        if (problemId !== ID) {
          throw new Refused(new ProblemGone({ id: problemId }));
        }
        return problem;
      },
    });
  });
  app.say("harbor", "idle", [
    user("Run the linter"),
    calls("look", "bash", { command: "ls" }),
    result("look", "bash", "README.md"),
    calls("report", "report_problem", {
      title: "The linter was killed",
      wanted: "Run the linter",
      happened: "It was killed",
      severity: "slowed",
    }),
    result("report", "report_problem", "This is known, and your report bbbbbbbb is added to it: 2 reports by now."),
    agent("Done in two halves"),
  ]);
  app.server.answer("threads.send", app.take);
  await app.open("harbor");
});

const result = (callId: string, name: string, text: string): ToolResultItem => ({
  _tag: "ToolResult",
  callId: CallId.make(callId),
  name,
  text,
  answer: { start: 0, end: text.length },
  isError: false,
});
const row = () => [...document.querySelectorAll<HTMLElement>("main [role=button]")].find(isReport);
const nameOf = (element: Element | undefined) => element?.getAttribute("aria-label") ?? "";
const isOpen = () => row()?.getAttribute("aria-expanded");
const isReport = (element: HTMLElement) => nameOf(element).startsWith("Reported problem");
/** Sends what is written, and has it as the server got it. */
async function sent() {
  const before = app.server.asked("threads.send").length;
  app.send();
  await app.until("the message", () => app.server.asked("threads.send").length > before);
  return app.server.asked("threads.send").at(-1)?.message.text;
}
const MENTION = `[@${TITLE}](loft:problems/problem/${ID})`;
const dialog = () => [...document.querySelectorAll("[role=dialog]")].at(-1);

it("stands in the thread with the problem that it was added to, while the work around it is folded", async () => {
  await app.until("the problem's own title", () => nameOf(row()) === `Reported problem: ${TITLE}, Done`);
  expect(document.querySelector("main")?.textContent).not.toContain("README.md");
  expect(isOpen()).toBe("false");

  flushSync(() => row()?.click());
  await app.sees("It was killed");
  await app.sees("Ran it in two halves");
  await app.misses("Somebody else's words");
  await app.misses("the first time");
});

it("copies an address that is a mention again in a message, and only for one that is there", async () => {
  const copied: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: (text: string) => Promise.resolve(void copied.push(text)) },
  });
  await app.press("Copy link");
  expect(copied).toEqual([`${window.location.origin}/pages/problems?row=${ID}`]);
  expect(isOpen()).toBe("true");

  paste(copied[0] ?? "");
  await app.until("a mention", () => app.written().includes(TITLE));
  expect(await sent()).toBe(MENTION);

  paste(`${copied[0]}\n# Please mend it`);
  await app.until("all that was pasted", () => app.written().includes("Please mend it"));
  expect(await sent()).toContain(copied[0]);

  const gone = `${window.location.origin}/pages/problems?row=6d0c7a1e-2f0b-4c57-9a43-0a4b6f0d1c11`;
  paste(gone);
  await app.until("the address as it is", () => app.written().includes(gone));
});

it("goes into the message of a thread that the person chooses, and into a new one", async () => {
  await app.press("Send to…");
  await app.until("the threads", () => dialog()?.textContent.includes("pier") === true);
  const pier = [...(dialog()?.querySelectorAll<HTMLElement>("[role=option]") ?? [])].find(({ textContent }) =>
    textContent.includes("pier"),
  );
  flushSync(() => pier?.click());
  await app.until("the other thread", () => window.location.pathname === "/threads/pier");
  await app.until("the problem in its message", () => app.written().includes(TITLE));
  expect(await sent()).toBe(MENTION);

  await app.open("harbor");
  await app.press("Send to…");
  await app.press("New thread");
  await app.until("a new thread", () => window.location.pathname === "/");
  await app.until("the problem in its message", () => app.written().includes(TITLE));
  expect(app.written()).not.toContain("loft:");
});

it("opens the problem from a mention, and from its address in a text", async () => {
  app.say("pier", "idle", [
    user(`Look at [@a problem](loft:problems/problem/${ID})`),
    agent(`It is ${window.location.origin}/pages/problems?row=${ID}`),
  ]);
  await app.open("pier");
  const link = () => document.querySelector<HTMLElement>(`main a[href$="row=${ID}"]`);
  await app.until("its title for the address", () => link()?.textContent.includes(TITLE) === true);
  const mention = [...document.querySelectorAll<HTMLElement>("main button[data-loft-mention]")].at(-1);
  expect(mention?.textContent).toContain(TITLE);
  flushSync(() => mention?.click());
  await app.until("the problem", () => dialog()?.textContent.includes("Ran it in two halves") === true);
  expect(window.location.pathname).toBe("/pages/problems");

  await app.press("Cancel");
  await app.until("its page", () => dialog() === undefined);
  await app.open("pier");
  flushSync(() => link()?.click());
  await app.until("the problem again", () => dialog()?.textContent.includes("Ran it in two halves") === true);
});

/** As from the address bar. */
function paste(text: string) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: { files: [], getData: (type: string) => (type === "text/plain" ? text : "") },
  });
  flushSync(() => document.querySelector("[contenteditable=true]")?.dispatchEvent(event));
}

import { openApp } from "./app.ts";

import { CallId } from "@loft/domain/CallId";
import type { Settings } from "@loft/domain/Settings";
import { changedBy } from "@loft/domain/SettingsChange";
import { ThreadId } from "@loft/domain/Thread";
import type { SaidView } from "@loft/domain/ThreadView";
import { afterEach, expect, it } from "vite-plus/test";

import { bash, says } from "@loft/client/testing/turns";

const EACH: SaidView = { isTogether: false, folds: false };
let settings: Settings = {};
const app = await openApp(
  ["tides", "ebb", "table", "delegated", "worker", "solo", "solo-worker", "echoes"],
  (server) => {
    server.answer("settings.get", () => settings);
    server.answer("settings.change", (change) => {
      settings = changedBy(settings, change);
      return settings;
    });
  },
);
/** As somebody has chosen it elsewhere. */
const lookAs = (view: SaidView) => {
  settings = { view };
  app.server.tell("changes.watch", [["settings"]]);
};
afterEach(() => {
  lookAs({});
});

it("shows what is chosen in the settings of threads, where it is changed at once", async () => {
  lookAs({ ...EACH, "shows.thinking": false });
  app.say("tides", "idle", [
    { _tag: "User", text: "When is high water?" },
    says("", [bash("a", "tide --next")], "The harbor has a table"),
    says("At noon."),
  ]);
  await app.open("tides");
  await app.sees("At noon.");
  await app.sees("tide --next");
  expect(app.count("The harbor has a table")).toBe(0);
  window.history.pushState(null, "", "/threads/tides?settings=view");
  await app.press("Normal");
  await app.until("the change", () => app.server.asked("settings.change").at(-1) !== undefined);
  expect(app.server.asked("settings.change").at(-1)).toEqual({ view: null });
});

it("unfolds the work of a turn from the row under its answer where the line is hidden", async () => {
  lookAs({ line: "hidden" });
  await app.open("tides");
  await app.until("no line of the turn", () => app.count("Worked for") === 0);
  const work = () => app.buttonsSaying("1 step")[0];
  await app.until("the work under the answer", () => work()?.getAttribute("aria-expanded") === "false");
  expect(app.count("Ran 1 command")).toBe(0);
  work()?.click();
  await app.sees("Ran 1 command");
});

it("says under the answer of a stopped turn that it was stopped, with nothing above it", async () => {
  lookAs({ line: "hidden" });
  app.say("ebb", "stopped", [
    { _tag: "User", text: "When is low water?" },
    says("", [bash("b", "tide --low")]),
    says("At six"),
  ]);
  app.say("ebb", "idle", [{ _tag: "User", text: "Go on." }, says("In the morning.")]);
  await app.open("ebb");
  await app.sees("In the morning.");
  const [work] = app.buttonsSaying("Stopped after");
  expect(work?.textContent).toContain("1 step");
  expect(app.count("You stopped")).toBe(0);
  work?.click();
  await app.sees("tide --low");
});

it("opens just the active command, which can still be shut and opened by hand", async () => {
  lookAs({ ...EACH, "content.commands": "active" });
  app.say("table", "running", [
    { _tag: "User", text: "Check the table" },
    says("", [bash("first", "cat tides.txt"), bash("last", "git status")]),
  ]);
  await app.open("table");
  const latest = await app.button("git status");
  expect(latest.getAttribute("aria-expanded")).toBe("true");
  expect((await app.button("Read tides.txt")).getAttribute("aria-expanded")).toBe("false");
  await app.press("git status");
  await app.until("the command closes", () => latest.getAttribute("aria-expanded") === "false");
  await app.press("git status");
  await app.until("the command opens", () => latest.getAttribute("aria-expanded") === "true");
});

it("omits Worked-for on turns without an assistant reply while keeping compact fold and active-agent info", async () => {
  lookAs({ line: "hidden" });
  app.know("worker", {
    title: "Check workspace lint",
    state: "running",
    parent: { threadId: ThreadId.make("delegated"), callId: CallId.make("sub") },
  });
  app.say("delegated", "idle", [
    { _tag: "User", text: "Check lint and logs" },
    says("", [bash("r1", "cat a.log")]),
    { _tag: "ToolResult", callId: CallId.make("r1"), name: "bash", text: "ok", isError: false },
    says("", [{ callId: CallId.make("sub"), name: "delegate", arguments: { title: "Check workspace lint" } }]),
  ]);

  await app.open("delegated");
  await app.sees("Check workspace lint");
  await app.until("compact fold with active agent", () => app.buttonsSaying("1 active agent").length > 0);
  expect(app.count("Worked for")).toBe(0);
  const [fold] = app.buttonsSaying("1 active agent");
  expect(fold?.textContent).toContain("1 step");
  expect(fold?.textContent).toContain("1 active agent");
  expect(app.count("Read a.log")).toBe(0);
  fold?.click();
  await app.sees("Read a.log");
  expect(app.count("Worked for")).toBe(0);
});

it("shows active agent cleanly without leading separator or Worked-for when no steps are folded", async () => {
  lookAs({ line: "hidden" });
  app.know("solo-worker", {
    title: "Lint runner",
    state: "running",
    parent: { threadId: ThreadId.make("solo"), callId: CallId.make("sub-only") },
  });
  app.say("solo", "idle", [
    { _tag: "User", text: "Run lint in subagent" },
    says("", [{ callId: CallId.make("sub-only"), name: "delegate", arguments: { title: "Lint runner" } }]),
  ]);

  await app.open("solo");
  await app.sees("Lint runner");
  await app.sees("1 active agent");
  expect(app.count("Worked for")).toBe(0);
  expect(app.count("· 1 active agent")).toBe(0);
});

it("suppresses adjacent command outcome echoes while keeping non-adjacent outcomes", async () => {
  lookAs({ line: "hidden" });
  app.say("echoes", "idle", [
    { _tag: "User", text: "Run integration suite" },
    says("", [
      {
        callId: CallId.make("c3"),
        name: "bash",
        arguments: { command: "pnpm test:e2e", description: "Run integration suite" },
      },
    ]),
    { _tag: "ToolResult", callId: CallId.make("c3"), name: "bash", text: "goes on", isError: false, left: "goesOn" },
    says("Running the integration suite in the background."),
    {
      _tag: "Outcome",
      callId: CallId.make("c3"),
      call: "call-3",
      name: "bash",
      state: "done",
      text: "18 passed",
    },
  ]);
  app.say("echoes", "idle", [
    { _tag: "User", text: "Check types" },
    says("", [
      {
        callId: CallId.make("c1"),
        name: "bash",
        arguments: { command: "pnpm check:types", description: "Move refresh to typed CI and check types" },
      },
    ]),
    { _tag: "ToolResult", callId: CallId.make("c1"), name: "bash", text: "goes on", isError: false, left: "goesOn" },
    {
      _tag: "Outcome",
      callId: CallId.make("c1"),
      call: "call-1",
      name: "bash",
      state: "failed",
      text: "type error",
    },
    says("", [
      {
        callId: CallId.make("c2"),
        name: "bash",
        arguments: { command: "pnpm typecheck", description: "Expose typed pin errors and recheck workspace types" },
      },
    ]),
    { _tag: "ToolResult", callId: CallId.make("c2"), name: "bash", text: "goes on", isError: false, left: "goesOn" },
    {
      _tag: "Outcome",
      callId: CallId.make("c2"),
      call: "call-2",
      name: "bash",
      state: "done",
      text: "0 errors",
    },
  ]);

  await app.open("echoes");
  await app.sees("Expose typed pin errors and recheck workspace types");
  expect(app.count("Worked for")).toBe(0);
  expect(app.count("Failed · Move refresh to typed CI and check types")).toBe(1);
  expect(app.count("Expose typed pin errors and recheck workspace types")).toBe(1);
  expect(app.count("Done · Expose typed pin errors and recheck workspace types")).toBe(0);
  expect(app.count("Done · Run integration suite")).toBe(1);
});

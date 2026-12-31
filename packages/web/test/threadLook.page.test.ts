import { openApp } from "./app.ts";

import type { Settings } from "@loft/domain/Settings";
import { changedBy } from "@loft/domain/SettingsChange";
import type { SaidView } from "@loft/domain/ThreadView";
import { afterEach, expect, it } from "vite-plus/test";

import { bash, says } from "@loft/client/testing/turns";

const EACH: SaidView = { isTogether: false, folds: false };
let settings: Settings = {};
const app = await openApp(["tides", "ebb", "table"], (server) => {
  server.answer("settings.get", () => settings);
  server.answer("settings.change", (change) => {
    settings = changedBy(settings, change);
    return settings;
  });
});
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
  expect((await app.button("cat tides.txt")).getAttribute("aria-expanded")).toBe("false");
  await app.press("git status");
  await app.until("the command closes", () => latest.getAttribute("aria-expanded") === "false");
  await app.press("git status");
  await app.until("the command opens", () => latest.getAttribute("aria-expanded") === "true");
});

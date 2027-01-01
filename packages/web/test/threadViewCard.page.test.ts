import { allHere, openApp } from "./app.ts";

import { PresetId } from "@loft/domain/Preset";
import type { Settings } from "@loft/domain/Settings";
import { changedBy } from "@loft/domain/SettingsChange";
import { bash, says } from "@loft/client/testing/turns";
import { afterEach, beforeEach, expect, it } from "vite-plus/test";

const EACH = { isTogether: false, folds: false } as const;
let settings: Settings = {};
const app = await openApp(["tides", "pier"], (server) => {
  server.answer("settings.get", () => settings);
  server.answer("settings.change", (change) => {
    settings = changedBy(settings, change);
    return settings;
  });
});
app.say("tides", "idle", [
  { _tag: "User", text: "When is high water?" },
  says("Let me look.", [bash("table", "cat tides.txt"), bash("checked", "git status")]),
  says("At noon."),
]);
beforeEach(async () => {
  settings = { view: EACH };
  app.server.tell("changes.watch", [["settings"]]);
  await app.open("tides");
  await app.sees("cat tides.txt");
});

afterEach(async () => {
  app.key("Escape");
  await app.until("the card is gone", () => allHere("[role=dialog]").length === 0);
});

/** Presses something in the menu of a step. */
const choose = async (step: string, entry: string) => {
  const row = await app.button(step);
  row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
  await app.press(entry);
};
/** Turns something on or off by its name. */
const turn = async (name: string) => {
  const line = () => allHere("label").find((one) => one.textContent === name);
  await app.until(`the line of ${name}`, () => line() !== undefined);
  line()?.click();
};

it("folds what is turned off, marks where it is now, and says so everywhere", async () => {
  await choose("cat tides.txt", "View…");
  await turn("Commands");
  // What is gone is counted in the line of its turn.
  await app.until("the mark", () => document.querySelector("[data-mark=changed]")?.textContent === "2 hidden");
  expect(app.count("cat tides.txt")).toBe(0);
  await app.sees("At noon.");
  expect(settings.view).toEqual({ ...EACH, "shows.commands": false });
  // It stays there, or all below it would move.
  expect((await app.button("Expand content of commands: never")).matches(":disabled")).toBe(true);
  await app.press("Reset");
  await app.until("nothing that is said there", () => settings.view === undefined);
});

it("keeps one kind in sight from the menu of a step, whatever becomes of its group", async () => {
  await choose("git status", "Always show Git commands");
  await app.until("what is said", () => settings.view?.["only.git"] === "shown");
  await app.until("the mark", () => document.querySelector("[data-mark=changed]") !== null);
  // Nothing folds under the hand that chose it.
  expect(app.count("cat tides.txt")).toBe(1);
  settings = { view: { "only.git": "shown" } };
  app.server.tell("changes.watch", [["settings"]]);
  await app.until("the turn is folded", () => app.count("cat tides.txt") === 0);
  expect(app.count("git status")).toBe(1);
});

it("opens a folded turn to show what a switch does, leaves it open, and says there what is hidden", async () => {
  await choose("cat tides.txt", "View…");
  settings = {};
  app.server.tell("changes.watch", [["settings"]]);
  await app.until("the turn is folded", () => app.count("cat tides.txt") === 0);
  await turn("Commands");
  await app.sees("2 hidden");
  await app.sees("Let me look.");
  app.key("Escape");
  await app.press("Show 2 hidden");
  await app.sees("Ran 2 commands");
  expect(app.count("Let me look.")).toBe(1);
});

it("saves while active from the card", async () => {
  await choose("cat tides.txt", "View…");
  await app.press("Expand content of commands: never");
  await app.press("While active");
  await app.button("Expand content of commands: while active");
  expect(settings.view).toEqual({ ...EACH, "content.commands": "active" });
});

it("uses a project's view for its steps without changing the global view", async () => {
  app.say("pier", "idle", [
    { _tag: "User", text: "How long is the pier?" },
    says("Let me check.", [bash("measure", "cat pier.txt")]),
    says("Thirty metres."),
  ]);
  const id = encodeURIComponent("project of pier");
  window.history.pushState(null, "", `/threads/tides?projectSettings=${id}&projectPage=view`);
  await app.press("Calm");
  await app.until("the saved view", () => app.server.asked("projects.configure").length === 1);
  await app.press("Close settings");
  await app.open("pier");
  await app.sees("Thirty metres.");
  await app.until("the folded project view", () => app.count("cat pier.txt") === 0);

  window.history.pushState(null, "", `/threads/pier?projectSettings=${id}&projectPage=view`);
  await app.press("Full");
  await app.until("the full view", () => app.server.asked("projects.configure").length === 2);
  await app.press("Close settings");
  await app.sees("cat pier.txt");
  await choose("cat pier.txt", "View…");
  await app.press("Reset");
  await app.until(
    "resetting the project view",
    () => app.server.asked("projects.configure").at(-1)?.settings.view === null,
  );
  expect(settings.view).toEqual(EACH);
});

it("shows the lock on the view card when a preset takes over", async () => {
  await choose("cat tides.txt", "View…");
  app.server.answer("presets.list", () => [
    {
      id: PresetId.make("office"),
      name: "Office",
      mode: "enforced",
      priority: 1,
      holds: [{ _tag: "Everywhere" }],
      settings: { view: EACH },
    },
  ]);
  app.server.tell("changes.watch", [["presets"]]);
  await app.until("view card locked", () =>
    allHere("span").some((one) => one.textContent.startsWith("From preset “Office”")),
  );
  expect((await app.button("Expand content of commands: never")).closest("fieldset[disabled]")).toBeTruthy();
  expect((await app.button("Reset")).matches(":disabled")).toBe(true);
});

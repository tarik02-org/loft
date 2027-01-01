import { openApp } from "./app.ts";
import { typeInto } from "./draw.ts";
import { coding } from "./runningPlugin.ts";
import { preset, setPresets } from "./settingsServer.ts";

import { MadeLevelId } from "@loft/domain/LevelId";
import { MayAskId, Tag } from "@loft/domain/MayAsk";
import type { MayAsk, Tagged } from "@loft/domain/MayAsk";
import { whoKey } from "@loft/domain/Who";
import type { Policy } from "@loft/domain/Policy";
import { PolicyId } from "@loft/domain/Policy";
import type { GlobalSettings as Settings } from "@loft/domain/Settings";
import { changedBy } from "@loft/domain/SettingsChange";
import { wordsAfter } from "@loft/domain/ToolWords";
import type { ToolWords } from "@loft/domain/ToolWords";
import { ZoneId } from "@loft/domain/Zone";
import { flushSync } from "react-dom";
import { beforeEach, expect, it } from "vite-plus/test";

// What agents may do, as a person says it in the settings.

const WORK = ZoneId.make("00000000-0000-4000-8000-0000000000aa");
let settings: Settings = {};
let policies: ReadonlyArray<Policy> = [];
let mayAsk: ReadonlyArray<MayAsk> = [];
const ROBIN = { service: "slack", place: "T0AC", id: "U8" };
let tagged: ReadonlyArray<Tagged> = [{ tag: Tag.make("work"), name: "Robin", who: ROBIN }];
let taggedFails = false;
let words: ToolWords = { set: "code", categories: {}, tools: {} };

const app = await openApp(["Tidewatch"], (server) => {
  server.answer("zones.list", () => [{ id: WORK, name: "Work", isUsual: true, settings: {} }]);
  server.answer("settings.get", () => settings);
  server.answer("settings.change", (change) => {
    settings = changedBy(settings, change);
    return settings;
  });
  server.answer("levels.list", () => []);
  server.answer("levels.create", ({ name, lines }) => ({
    id: MadeLevelId.make("00000000-0000-4000-8000-0000000000cc"),
    name,
    lines,
    replacedBy: null,
  }));
  server.answer("policies.list", () => policies);
  server.answer("policies.create", ({ newId: _newId, ...wanted }) => {
    const made = { ...wanted, id: PolicyId.make("careful") };
    policies = [...policies, made];
    return made;
  });
  server.answer("requests.byHand", () => []);
  server.answer("requests.mayAsk", () => mayAsk);
  server.answer("requests.tagged", () => {
    if (taggedFails) {
      throw new Error("tagged unavailable");
    }
    return tagged;
  });
  server.answer("requests.letAsk", (one) => {
    mayAsk = [{ ...one, accounts: [ROBIN], saidAt: 1, used: 0, lastUsed: null }];
  });
  server.answer("requests.takeTag", ({ tag, accounts }) => {
    const gone = new Set(accounts.map(whoKey));
    tagged = tagged.filter((one) => one.tag !== tag || !gone.has(whoKey(one.who)));
  });
  server.answer("plugins.watch", () => [
    [
      {
        ...coding,
        tools: [
          {
            set: "code",
            tools: [
              { name: "merge", category: "dangerous" },
              { name: "comment", category: "write" },
            ],
          },
        ],
      },
    ],
  ]);
  server.answer("tools.words", () => [words]);
  server.answer("tools.say", (change) => {
    words = { set: change.set, ...wordsAfter(words, change) };
  });
});

const PRESSED = "button, [role=radio], [role=switch], [role=menuitem], [role=option], [role=combobox]";
const nameOf = (one: HTMLElement) =>
  one.getAttribute("aria-label") ?? (one.textContent === "" ? one.closest("label") : one)?.textContent;
/** The newest of what is called so and can be pressed, on whatever lies in front. */
const called = (name: string) =>
  [...document.querySelectorAll<HTMLElement>(PRESSED)].findLast(
    (one) => !one.matches(":disabled") && nameOf(one) === name,
  );
const press = async (name: string) => {
  await app.until(name, () => called(name) !== undefined);
  flushSync(() => {
    const found = called(name);
    // The page of the tests has a label press what it is for once more, also where that has been pressed itself.
    (found?.closest("label") ?? found)?.click();
  });
};
const field = (selector: string) => document.querySelector<HTMLInputElement>(selector);
const write = async (selector: string, text: string) => {
  await app.until(selector, () => field(selector) !== null);
  const found = field(selector);
  if (found !== null) {
    typeInto(found, text);
  }
};
const sections = () => [...document.querySelectorAll("[role=dialog] section h2")].map((heading) => heading.textContent);

/** The rows that are marked as the usual level. */
const usual = () =>
  [...document.querySelectorAll("[data-setting]")]
    .filter((row) => row.textContent.endsWith("Default"))
    .map((row) => row.getAttribute("data-setting"));

beforeEach(async () => {
  settings = {};
  policies = [];
  mayAsk = [];
  tagged = [{ tag: Tag.make("work"), name: "Robin", who: ROBIN }];
  taggedFails = false;
  words = { set: "code", categories: {}, tools: {} };
  window.history.pushState(null, "", "/");
  app.server.tell("changes.watch", [["settings", "policies"]]);
  await app.until("no settings", () => document.querySelector("[role=dialog]") === null);
});

it("makes a policy of lines, for a place", async () => {
  window.history.pushState(null, "", "/?settings=permissions");
  await press("Add to Policies");
  await write("input[name=name]", "Careful");
  await press("Add a rule");
  await write("input[aria-label='Search what the rule is about']", "merge");
  await press("mergeTool of Coding");
  await press("Everywhere");
  await press("Work");
  await press("Save");
  await app.until("the policy", () => app.server.asked("policies.create").length === 1);
  expect(app.server.asked("policies.create")).toMatchObject([
    {
      name: "Careful",
      lines: [{ thing: { _tag: "Tool", tool: "code/merge" }, word: "ask" }],
      holds: [{ _tag: "Zone", zoneId: WORK }],
    },
  ]);
  await app.until("its row", () => document.querySelector("[data-setting=careful]") !== null);
  expect(document.querySelector("[data-setting=careful]")?.textContent).toContain("Work");
});

it("marks the usual level where it is chosen, and has another become it", async () => {
  window.history.pushState(null, "", "/?settings=permissions");
  await app.until("the usual one", () => usual().join() === "work");
  expect(sections()).not.toContain("Default level");
  await press("Colleague");
  await press("Default for new threads");
  await press("Save");
  await app.until("the other one", () => usual().join() === "colleague");
  expect(settings.level).toBe("colleague");
});

it("says of a tool of a plugin what it is, and what agents may do with it", async () => {
  window.history.pushState(null, "", "/?settings=plugins");
  await press("More for Coding");
  await press("Tools…");
  await press("merge");
  await press("Writing");
  await app.until("the category", () => words.tools["merge"]?.category === "write");
  await press("Never");
  await app.until("the word", () => words.tools["merge"]?.word === "never");
  // What the plugin says itself is nothing to keep.
  await press("Dangerous");
  await app.until("its own category", () => words.tools["merge"]?.category === undefined);
  expect(words.tools).toEqual({ merge: { word: "never" } });
});

it("lets everybody with a tag ask for something, and says who that is", async () => {
  window.history.pushState(null, "", "/?settings=permissions");
  await press("Add to Others may ask for");
  await write("textarea[name=words]", "a deploy to staging");
  await press("Save");
  await app.until("what is missing", () =>
    Boolean(document.querySelector("[role=alert]")?.textContent.includes("Choose a tag")),
  );
  expect(app.server.asked("requests.letAsk")).toEqual([]);
  await press("Tag: Choose a tag");
  await press("work");
  await press("Save");
  await app.until("its row", () => document.body.textContent.includes("work: a deploy to staging"));
  expect(app.server.asked("requests.letAsk")).toMatchObject([
    { words: "a deploy to staging", whom: { _tag: "Tag", tag: "work" }, projectId: null },
  ]);
  expect(document.querySelector(`[data-setting="${mayAsk[0]?.id}"]`)?.textContent).toContain("Robin · In any project");
  await press("work: a deploy to staging");
  await press("Remove Robin from work");
  await app.until("taken away", () => app.server.asked("requests.takeTag").length === 1);
  expect(app.server.asked("requests.takeTag")).toMatchObject([{ tag: "work", accounts: [ROBIN] }]);
});

it("does not pretend nobody has a tag when tagged accounts fail to load", async () => {
  taggedFails = true;
  mayAsk = [
    {
      id: MayAskId.make("00000000-0000-4000-8000-000000000099"),
      words: "a deploy to staging",
      whom: { _tag: "Tag", tag: Tag.make("work") },
      accounts: [ROBIN],
      projectId: null,
      saidAt: 1,
      used: 0,
      lastUsed: null,
    },
  ];
  window.history.pushState(null, "", "/?settings=permissions");
  app.server.tell("changes.watch", [["policies"]]);
  await app.until("its row", () => document.body.textContent.includes("work: a deploy to staging"));
  await app.until("load error", () => document.querySelector("[role=alert]") !== null);
  expect(document.querySelector(`[data-setting="${mayAsk[0]?.id}"]`)?.textContent).not.toContain(
    "No contact has this tag",
  );
  expect(document.querySelector(`[data-setting="${mayAsk[0]?.id}"]`)?.textContent).toContain(
    "Couldn’t load who has this tag",
  );
});

it("can show a level again even with every choice hidden", async () => {
  settings = { level: "work", hiddenLevels: ["work", "ask", "read", "full", "colleague"] };
  window.history.pushState(null, "", "/?settings=permissions");
  app.server.tell("changes.watch", [["settings"]]);
  await app.until("hidden choices", () => sections().includes("Hidden"));
  await press("More for Standard");
  await press("Show in pickers");
  await app.until("shown again", () => !settings.hiddenLevels?.includes("work"));
  expect(settings.level).toBe("work");
  expect(usual()).toEqual(["work"]);
});

it("saves the order from the row menu without changing the default", async () => {
  window.history.pushState(null, "", "/?settings=permissions");
  await app.until("no levels hidden", () => usual().join() === "work" && !sections().includes("Hidden"));
  await press("More for Standard");
  await press("Move up");
  await app.until("saved order", () => settings.levelOrder !== undefined);
  expect(settings).toEqual({ levelOrder: ["read", "ask", "work", "colleague", "full"] });
});

it("marks the enforced default and disables the alternative editor in the level dialog", async () => {
  settings = { level: "ask" };
  setPresets(app.server, [preset({ level: "read" })], "settings");
  window.history.pushState(null, "", "/?settings=permissions");
  await app.until("the enforced level", () => usual().join() === "read");
  await app.press("From preset “Office”Enforced");
  await app.button("Settings of: Office");
  await app.button("Reset Default level");
  window.history.pushState(null, "", "/?settings=permissions");
  await app.until("the list of levels", () => usual().join() === "read");
  await press("Colleague");
  await app.until(
    "the default switch",
    () =>
      document.querySelector(
        "[role=dialog] [role=dialog] [role=switch], [role=dialog] fieldset[disabled] [role=switch]",
      ) !== null,
  );
  expect(field("fieldset[disabled] [role=switch]")).not.toBeNull();
  expect(settings.level).toBe("ask");
});

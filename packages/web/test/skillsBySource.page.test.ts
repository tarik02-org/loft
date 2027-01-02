import { typeInto } from "./draw.ts";
import { openApp, saidNext } from "./app.ts";
import { preset, setPresets } from "./settingsServer.ts";

import { DraftId, DraftKind } from "@loft/domain/Draft";
import { refOf, SKILL } from "@loft/domain/Equipment";
import type { Instance } from "@loft/domain/Instance";
import type { Settings } from "@loft/domain/Settings";
import { groupFrom, SkillName } from "@loft/domain/Skill";
import type { Skill, SkillSource } from "@loft/domain/Skill";
import { ALL_ZONES } from "@loft/domain/Zones";
import { expect, it } from "vite-plus/test";
import { flushSync } from "react-dom";

const TIDES = "skill/git.example/tides/skills/*";
const version = { digest: "1", commit: "abcdef0123", description: "", notes: [] };
const skill = (name: string, source: SkillSource, newer: Skill["newer"] = null): Skill => ({
  name: SkillName.make(name),
  source,
  current: version,
  newer,
  updatedAt: 0,
  checkedAt: 0,
  problem: null,
});
const from = (url: string, folder: string): SkillSource => ({
  _tag: "Repository",
  url,
  ref: null,
  folder,
  credential: null,
});
const SKILLS = [
  skill("charts", from("https://git.example/tides/skills", "sea/charts"), version),
  skill("knots", from("git@git.example:tides/skills.git", "deck/knots")),
  skill("own-rules", { _tag: "Own" }),
  // So many are searched.
  ...Array.from({ length: 6 }, (_, index) => skill(`other-${index}`, { _tag: "Own" })),
];
const instanceOf = ({ name, source }: Skill): Instance => {
  const group = groupFrom(source);
  return {
    ref: refOf(SKILL, name),
    kindName: "Skill",
    about: "",
    zones: ALL_ZONES,
    problem: null,
    usual: null,
    place: { page: "skills", row: name },
    canBeMain: false,
    canRename: false,
    isTemporary: false,
    ...(group === undefined ? {} : { group: { key: group.key, name: group.name } }),
  };
};

/** What each row says that agents have of it. */
const levels = () =>
  Object.fromEntries(
    [...document.querySelectorAll("main [data-setting]")]
      .map((row) => [
        row.getAttribute("data-setting"),
        row.querySelector("[aria-label^='For agents: ']")?.textContent ?? "",
      ])
      .filter(([name]) => name?.startsWith("other") === false),
  );
const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("main button")].find(
    (one) => (one.getAttribute("aria-label") ?? one.textContent.trim()) === name,
  );

const look = (words: string) => {
  const search = document.querySelector<HTMLInputElement>("main input[aria-label='Search skills']");
  flushSync(() => {
    if (search !== null) {
      typeInto(search, words);
    }
  });
};

it("has the skills of a source below it, with what is said of all of them", { timeout: 30_000 }, async () => {
  const settings: Settings = { level: "ask", equipment: { [TIDES]: "off", "skill/knots": "on" } };
  const app = await openApp(["Tidewatch"], (server) => {
    server.answer("settings.get", () => settings);
    server.answer("equipment.list", () => SKILLS.map(instanceOf));
    server.answer("skills.list", () => SKILLS);
    server.answer("skills.servers", () => []);
    const begun = { at: null, since: 1, content: { fields: { name: "begun-one" }, by: "another page" } };
    server.answer("drafts.watch", () => [
      {
        isAll: true,
        at: saidNext(),
        values: [
          {
            id: DraftId.make("11111111-2222-4333-8444-666666666666"),
            kind: DraftKind.make("skill"),
            isOthers: false,
            value: JSON.stringify(begun),
          },
        ],
      },
    ]);
  });
  const press = async (name: string) => {
    await app.until(name, () => button(name) !== undefined);
    flushSync(() => button(name)?.click());
  };
  const come = (what: Readonly<Record<string, string>>) =>
    app.until(JSON.stringify(what), () => JSON.stringify(levels()) === JSON.stringify(what));
  window.history.pushState(null, "", "/skills");
  // One that is as its source says nothing more.
  await come({ [TIDES]: "Off", charts: "", knots: "On", "own-rules": "On demand" });
  expect(button("Newer versions: 1")).toBeDefined();
  await app.sees("begun-one");

  await press("tides/skills");
  await come({ [TIDES]: "Off", "own-rules": "On demand" });

  // What is folded is found all the same, with what it is from.
  look("knots");
  await come({ [TIDES]: "Off", knots: "On" });
  await app.misses("begun-one");
  look("");
  await come({ [TIDES]: "Off", "own-rules": "On demand" });
  await press("tides/skills");

  setPresets(app.server, [
    preset({ equipment: { [TIDES]: "off" } }, { name: "Safety", id: "11111111-2222-4333-8444-555555555555" }),
  ]);
  await come({ [TIDES]: "Off", charts: "", knots: "", "own-rules": "On demand" });

  // That is changed where all equipment is.
  await press("For agents: Off");
  await app.until("the settings", () => window.location.search.includes("settings=general"));
  expect(new URLSearchParams(window.location.search).get("row")).toBe(TIDES);
});

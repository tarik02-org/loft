import { typeInto } from "./draw.ts";
import { openApp } from "./app.ts";

import { refOf, SKILL } from "@loft/domain/Equipment";
import type { Instance } from "@loft/domain/Instance";
import type { Settings } from "@loft/domain/Settings";
import { PresetId } from "@loft/domain/Preset";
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

const inSettings = <Kind extends HTMLElement>(selector: string) => [
  ...document.querySelectorAll<Kind>(`[role=dialog] :is(${selector})`),
];
/** What each row says that agents have of it. */
const levels = () =>
  Object.fromEntries(
    inSettings("[aria-label^='For agents: ']:not([aria-label*=other])").map((one) => [
      one.getAttribute("aria-label")?.replace("For agents: ", ""),
      one.textContent.trim(),
    ]),
  );
const button = (name: string) =>
  inSettings<HTMLButtonElement>("button").find(
    (one) => (one.getAttribute("aria-label") ?? one.textContent.trim()) === name,
  );

const look = (words: string) => {
  const [search] = inSettings<HTMLInputElement>("input[aria-label='Search skills']");
  flushSync(() => {
    if (search !== undefined) {
      typeInto(search, words);
    }
  });
};

it("has the skills of a source below it, with what is said of all of them", { timeout: 30_000 }, async () => {
  let settings: Settings = { level: "ask", equipment: { [TIDES]: "off", "skill/knots": "on" } };
  const app = await openApp(["Tidewatch"], (server) => {
    server.answer("settings.get", () => settings);
    server.answer("equipment.list", () => SKILLS.map(instanceOf));
    server.answer("skills.list", () => SKILLS);
    server.answer("skills.servers", () => []);
  });
  const { server } = app;
  const press = async (name: string) => {
    await app.until(name, () => button(name) !== undefined);
    flushSync(() => button(name)?.click());
  };
  const come = (what: Readonly<Record<string, string>>) =>
    app.until(JSON.stringify(what), () => JSON.stringify(levels()) === JSON.stringify(what));
  window.history.pushState(null, "", "/?settings=skills");
  await come({ "tides/skills": "Off", charts: "Off", knots: "On", "own-rules": "On demand" });
  expect(button("Newer versions: 1")).toBeDefined();

  await press("tides/skills");
  await come({ "tides/skills": "Off", "own-rules": "On demand" });

  // What is folded is found all the same, with what it is from.
  look("knots");
  await come({ "tides/skills": "Off", knots: "On" });
  look("");
  await come({ "tides/skills": "Off", "own-rules": "On demand" });
  await press("tides/skills");

  // The page reads them again after that.
  server.answer("settings.change", () => {
    settings = { equipment: { "skill/knots": "on" } };
    return settings;
  });
  await press("Reset tides/skills");
  await come({ "tides/skills": "On demand", charts: "On demand", knots: "On", "own-rules": "On demand" });
  expect(server.asked("settings.change")).toEqual([{ equipment: { [TIDES]: null } }]);

  server.answer("presets.list", () => [
    {
      id: PresetId.make("11111111-2222-4333-8444-555555555555"),
      name: "Safety",
      priority: 1,
      mode: "enforced",
      holds: [{ _tag: "Everywhere" }],
      settings: { equipment: { [TIDES]: "off" } },
    },
  ]);
  server.tell("changes.watch", [["presets"]]);
  await come({ "tides/skills": "Off", charts: "Off", knots: "Off", "own-rules": "On demand" });
  expect(button("For agents: knots")?.closest("fieldset[disabled]")).toBeTruthy();
  expect(button("Reset knots")).toBeUndefined();
  await app.sees("From preset “Safety”");
});

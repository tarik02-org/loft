import { typeInto } from "./draw.ts";
import { openApp } from "./app.ts";

import { Rejected } from "@loft/domain/error";
import type { Settings } from "@loft/domain/Settings";
import { OfferId, SkillName } from "@loft/domain/Skill";
import type { FoundSkill, Skill } from "@loft/domain/Skill";
import { beforeAll, expect, it } from "vite-plus/test";
import { flushSync } from "react-dom";

const URL = "https://git.example/tides/skills";
const version = (digest: string) => ({ digest, commit: null, description: "Keeps notes", notes: [] });
const known = (name: string, folder: string, newer: Skill["newer"] = null): Skill => ({
  name: SkillName.make(name),
  source: { _tag: "Repository", url: URL, ref: null, folder, credential: null },
  current: version("1"),
  newer,
  updatedAt: 0,
  checkedAt: 0,
  problem: null,
});
const found = (folder: string, name: string, digest = "1"): FoundSkill => ({
  ...version(digest),
  folder,
  name,
  files: [],
  problems: [],
});
const OFFER = {
  id: OfferId.make("offer"),
  skills: [found("notes", "Нотатки", "2"), found("diary", "Щоденник"), found("knots", "Knots")],
};
const settings: Settings = { equipment: { "skill/git.example/tides/skills/*": "off", "skill/charts": "on" } };

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["Tidewatch"], (server) => {
    server.answer("settings.get", () => settings);
    server.answer("skills.list", () => [
      known("our-notes", "notes", version("2")),
      known("knots", "knots"),
      known("charts", "charts"),
    ]);
    server.answer("skills.servers", () => []);
    server.answer("skills.files", () => ({ current: [], newer: [] }));
    server.answer("skills.look", () => OFFER);
    server.answer("skills.refs", () => ({ main: "main", branches: ["main"], tags: [] }));
    server.answer("skills.folders", () => ({ folders: [{ path: "", skills: 3 }], isCut: false }));
    server.answer("skills.choose", () => undefined);
    server.answer("skills.remove", () => undefined);
  });
  window.history.pushState(null, "", "/?settings=skills");
}, 30_000);

const all = <Kind extends HTMLElement>(selector: string) => [...document.querySelectorAll<Kind>(selector)];
/** What lies on top is the last one. */
const labelled = (name: string) =>
  all("button, input, [role=menuitem]").findLast(
    (one) => (one.getAttribute("aria-label") ?? one.textContent.trim()) === name && !one.matches(":disabled"),
  );
const press = async (name: string) => {
  await app.until(`${name}, to be pressed`, () => labelled(name) !== undefined);
  flushSync(() => labelled(name)?.click());
};
const ticks = () =>
  Object.fromEntries(
    all<HTMLInputElement>("ul[aria-label=Skills] input").map((one) => [one.getAttribute("aria-label"), one.checked]),
  );
const address = () => all<HTMLInputElement>("input[required]").at(-1);
const isOpen = () => document.querySelector("ul[aria-label=Skills] input") !== null;

it("changes all that is taken from a source with one press, by what was seen", async () => {
  await press("Newer versions: 1");
  await app.until("what is there", isOpen);
  expect(ticks()).toEqual({
    "Keep our-notes": true,
    "Newer version of our-notes": false,
    "Keep charts": true,
    "Keep knots": true,
    "Import Щоденник": false,
  });
  // It is gone from there, and stays until somebody wants it no more.
  expect(document.body.textContent).toContain("Missing");
  expect(labelled("Save")).toBeUndefined();

  await press("Newer version of our-notes");
  await press("Import Щоденник");
  await press("Keep charts");
  app.server.refuse(
    "skills.choose",
    new Rejected({ reason: { _tag: "Invalid" }, detail: "charts was changed meanwhile. Look again." }),
    ({ remove }) => remove.length === 1,
  );
  await press("Add 1, update 1, remove 1");
  await app.until("why not", () => document.body.textContent.includes("charts was changed meanwhile"));
  // Nothing of what was ticked is lost by that.
  expect(ticks()).toMatchObject({ "Keep charts": false, "Import Щоденник": true });
  await press("Keep charts");
  await press("Add 1, update 1");
  await app.until("the dialog to be gone", () => !isOpen());
  expect(app.server.asked("skills.choose").at(-1)).toMatchObject({
    offerId: "offer",
    add: [{ folder: "diary", name: "shchodennyk" }],
    update: [{ name: "our-notes", digest: "1" }],
    remove: [],
  });
});

it("shows what is taken already where somebody adds from the same address", async () => {
  await press("Add to Skills");
  await app.until("the field for the address", () => address() !== undefined);
  flushSync(() => {
    const field = address();
    if (field !== undefined) {
      typeInto(field, "git@git.example:tides/skills.git");
    }
  });
  await press("Continue");
  await app.until("what is there", isOpen);
  expect(ticks()).toMatchObject({ "Keep our-notes": true, "Import Щоденник": false });
  await press("Back");
  await press("Cancel");
});

it("asks once before a source is removed, with what goes with it", async () => {
  await press("More for tides/skills");
  await press("Remove…");
  await app.until("the question", () => document.body.textContent.includes("Remove 3 skills from tides/skills?"));
  const question = document.body.textContent;
  expect(question).toContain("Agents can no longer use these: our-notes, knots, charts.");
  expect(question).toContain("These settings are deleted: tides/skills Off; charts On.");
  await press("Remove");
  await app.until("the removal", () => app.server.asked("skills.remove").length > 0);
  expect(app.server.asked("skills.remove")).toEqual([{ names: ["our-notes", "knots", "charts"] }]);
});

import { agent, allHere, oneHere, openApp, user } from "./app.ts";
import { PHONE, sizePage, WIDE } from "./page.ts";

import { refOf, SKILL } from "@loft/domain/Equipment";
import type { Instance } from "@loft/domain/Instance";
import { groupFrom, SkillName } from "@loft/domain/Skill";
import type { Skill, SkillFile } from "@loft/domain/Skill";
import { ALL_ZONES } from "@loft/domain/Zones";
import { beforeAll, expect, it } from "vite-plus/test";

// One skill on a page of its own, and all that leads there.

const version = (digest: string, description: string) => ({ digest, commit: null, description, notes: [] });
const skill = (name: string, source: Skill["source"], newer: Skill["newer"] = null): Skill => ({
  name: SkillName.make(name),
  source,
  current: version("1", `About ${name}`),
  newer,
  updatedAt: 0,
  checkedAt: 0,
  problem: null,
});
const TIDES: Skill["source"] = {
  _tag: "Repository",
  url: "https://git.example/tides/skills",
  ref: null,
  folder: "charts",
  credential: null,
};
const file = (path: string, digest: string): SkillFile => ({ path, size: 9, isExecutable: false, digest });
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

let skills: ReadonlyArray<Skill> = [
  skill("charts", TIDES, version("2", "About charts")),
  skill("own-rules", { _tag: "Own" }),
];

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["harbour"], (server) => {
    server.files.set("/api/skill-files/text-1?name=SKILL.md", "# Rules");
    server.files.set("/api/skill-files/text-2?name=SKILL.md", "# Newer rules");
    server.answer("skills.list", () => skills);
    server.answer("equipment.list", () => skills.map(instanceOf));
    server.answer("skills.servers", () => []);
    server.answer("skills.files", ({ name }) => {
      const digest = skills.find((one) => one.name === name)?.current.digest ?? "1";
      return { current: [file("SKILL.md", `text-${digest}`), file("notes.md", "notes")], newer: [] };
    });
    server.answer("skills.edit", () => {
      skills = skills.map((one) =>
        one.name === "own-rules" ? { ...one, current: version("2", "About own-rules") } : one,
      );
    });
    server.answer("skills.remove", ({ names }) => {
      skills = skills.filter(({ name }) => !names.includes(name));
    });
  });
}, 30_000);

const at = () => window.location.pathname;
const heading = () => oneHere("main h1")?.textContent;
const field = () => document.querySelector<HTMLTextAreaElement>("textarea[aria-label='Text of SKILL.md']");

it("leads there from a mention and from old links to the settings, and shows how usual it is", async () => {
  for (const href of ["loft:skill/charts", "loft:settings/skills/charts"]) {
    app.say("harbour", "idle", [user("Which one?"), agent(`Use [the charts](${href}).`)]);
    await app.open("harbour");
    await app.until("the link", () => allHere("main a, main button").some((one) => one.textContent === "the charts"));
    allHere("main a, main button")
      .find(({ textContent }) => textContent === "the charts")
      ?.click();
    await app.until("the page", () => at() === "/skills/charts" && heading() === "charts");
    expect(window.location.search).toBe("");
  }
  await app.sees("About charts");
  // Its source has no row here that would say it.
  await app.button("For agents: On demand");
  await app.button("Newer version");
  // The row of the page it is on is in sight, whatever is folded.
  const row = [...document.querySelectorAll("nav[aria-label=Pages] a")].find(
    ({ textContent }) => textContent === "Skills",
  );
  expect(row?.getAttribute("aria-current")).toBe("page");
});

it("keeps what was written in one of one's own, and what was saved in its place", async () => {
  window.history.pushState(null, "", "/skills");
  await app.press("own-rules");
  await app.until("its text", () => at() === "/skills/own-rules" && field()?.value === "# Rules");
  await app.fill("Text of SKILL.md", "# Newer rules");
  await app.press("For agents: On demand");
  await app.until("the question", () => app.asksSomething());
  expect(at()).toBe("/skills/own-rules");
  expect(window.location.search).toBe("");
  await app.press("Cancel");
  const before = field();
  await app.press("Save");
  await app.until("no more to save", () => !allHere("main button").some(({ textContent }) => textContent === "Save"));
  expect(app.server.asked("skills.edit")).toEqual([
    { name: "own-rules", digest: "1", changes: [{ path: "SKILL.md", text: "# Newer rules" }] },
  ]);
  await app.until("the new version", () => app.server.asked("skills.files").length > 2);
  expect([field(), field()?.value]).toEqual([before, "# Newer rules"]);
});

it("is at the list once it is removed, and says so where a link leads to it", async () => {
  await app.press("More for own-rules");
  await app.press("Remove…");
  await app.press("Remove");
  await app.until("the list", () => at() === "/skills");
  window.history.pushState(null, "", "/skills/own-rules");
  await app.sees("There is no skill “own-rules”");
  await app.press("All skills");
  await app.until("the list again", () => at() === "/skills");
});

it("goes back on a phone to where it was opened from", async () => {
  sizePage(PHONE);
  await app.open("harbour");
  await app.touch("the charts");
  await app.until("the page", () => heading() === "charts");
  await app.touch("Back");
  await app.until("the thread", () => at() === "/threads/harbour");
  sizePage(WIDE);
});

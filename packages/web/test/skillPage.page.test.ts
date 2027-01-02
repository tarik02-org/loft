import { agent, allHere, oneHere, openApp, user } from "./app.ts";
import { PHONE, sizePage, WIDE } from "./page.ts";
import { Refused } from "./standInServer.ts";

import { NotFound } from "@loft/domain/error";
import { refOf, SKILL } from "@loft/domain/Equipment";
import type { Instance } from "@loft/domain/Instance";
import { groupFrom, OfferId, SkillName } from "@loft/domain/Skill";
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
  skill("knots", { ...TIDES, folder: "knots" }, version("2", "About knots")),
  ...["own-rules", "own-words", "own-signs"].map((name) => skill(name, { _tag: "Own" })),
];
const found = (name: string) => ({ ...version("2", `About ${name}`), folder: name, name, files: [], problems: [] });

const change = (name: string) => {
  skills = skills.map((one) => (one.name === name ? { ...one, current: version("2", `Changed ${name}`) } : one));
};
const remove = (name: string) => {
  skills = skills.filter((one) => one.name !== name);
};

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["harbour"], (server) => {
    server.files.set("/api/skill-files/text-1?name=SKILL.md", "# Rules");
    server.files.set("/api/skill-files/text-2?name=SKILL.md", "# Newer rules, as they are kept");
    server.answer("skills.list", () => skills);
    server.answer("equipment.list", () => skills.map(instanceOf));
    server.answer("skills.servers", () => []);
    server.answer("skills.files", ({ name }) => {
      const digest = skills.find((one) => one.name === name)?.current.digest ?? "1";
      return { current: [file("SKILL.md", `text-${digest}`), file("notes.md", "notes")], newer: [] };
    });
    server.answer("skills.look", () => ({ id: OfferId.make("offer"), skills: [found("charts"), found("knots")] }));
    server.answer("skills.edit", ({ name }) => {
      if (!skills.some((one) => one.name === name)) {
        throw new Refused(new NotFound({ entity: "Skill", id: name }));
      }
      change(name);
    });
    server.answer("skills.remove", ({ names }) => {
      names.forEach(remove);
    });
  });
}, 30_000);

const at = () => window.location.pathname;
const heading = () => oneHere("main h1")?.textContent;
const go = async (path: string) => {
  window.history.pushState(null, "", path);
  await app.until(path, () => heading() === path.split("/").at(-1));
};
/** As another window does it. */
const elsewhere = (happens: () => void) => {
  happens();
  app.server.tell("changes.watch", [["skills"]]);
};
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
  await app.until("what is kept now", () => field()?.value === "# Newer rules, as they are kept");
  expect(field()).toBe(before);

  elsewhere(() => {
    skills = skills.map((one) => (one.name === "own-rules" ? skill("own-rules", { _tag: "Own" }) : one));
  });
  await app.sees("About own-rules");
  await app.until("what was there first", () => field()?.value === "# Rules");
});

it("opens the newer version of the one that it was pressed for", async () => {
  await go("/skills/knots");
  await app.press("Newer version");
  await app.until("what is there", () => oneHere("ul[aria-label=Skills] [aria-current=true]") !== null);
  expect(oneHere("ul[aria-label=Skills] [aria-current=true]")?.textContent).toBe("knots");
  await app.press("Cancel");
});

it("loses nothing that is written while another window changes the same skill", async () => {
  await go("/skills/own-words");
  await app.until("its text", () => field()?.value === "# Rules");
  app.server.withhold("skills.files");
  elsewhere(() => {
    change("own-words");
  });
  await app.sees("Changed own-words");
  // What is in sight is still the version before.
  expect([field()?.value, field()?.readOnly]).toEqual(["# Rules", true]);
  app.server.giveNow("skills.files");
  await app.until("the new one", () => field()?.value.includes("as they are kept") === true && !field()?.readOnly);

  await app.fill("Text of SKILL.md", "# Mine");
  const before = app.server.asked("equipment.list").length;
  elsewhere(() => {
    remove("own-words");
  });
  await app.until("all to be read again", () => app.server.asked("equipment.list").length > before);
  await app.press("Save");
  await app.sees("Skill own-words does not exist");
  expect(field()?.value).toBe("# Mine");
  await app.press("Cancel");
  await app.sees("There is no skill “own-words”");
});

it("asks whoever leaves while it is saved", async () => {
  await go("/skills/own-signs");
  app.server.withhold("skills.edit");
  await app.fill("Text of SKILL.md", "# Signs");
  await app.press("Save");
  allHere("main a")
    .find(({ textContent }) => textContent === "Skills")
    ?.click();
  await app.until("the question", () => app.asksSomething());
  expect(at()).toBe("/skills/own-signs");
  await app.press("Cancel");
  app.server.giveNow("skills.edit");
  await app.sees("Changed own-signs");
});

it("is at the list once it is removed, and says so where a link leads to it", async () => {
  await go("/skills/own-rules");
  await app.press("More for own-rules");
  await app.press("Remove…");
  await app.press("Remove");
  await app.until("the list", () => at() === "/skills");
  await go("/skills/own-signs");
  await app.press("More for own-signs");
  await app.press("Remove…");
  elsewhere(() => {
    remove("own-signs");
  });
  await app.sees("There is no skill “own-signs”");
  await app.press("All skills");
  await app.until("the list again", () => at() === "/skills");
  expect(app.server.asked("skills.remove")).toEqual([{ names: ["own-rules"] }]);
});

it("leaves who has gone on where they are, once it is removed", async () => {
  await go("/skills/knots");
  app.server.withhold("skills.remove");
  await app.press("More for knots");
  await app.press("Remove…");
  await app.press("Remove");
  await app.press("Cancel");
  await app.open("harbour");
  const before = app.server.asked("skills.list").length;
  app.server.giveNow("skills.remove");
  await app.until("the list without it", () => app.server.asked("skills.list").length > before);
  await app.sees("the charts");
  expect(at()).toBe("/threads/harbour");
});

it("goes back on a phone to where it was opened from", async () => {
  sizePage(PHONE);
  await app.open("harbour");
  await app.touch("the charts");
  await app.until("the page", () => heading() === "charts");
  await app.touch("Back");
  await app.comesTo("harbour");
  expect(at()).toBe("/threads/harbour");
  sizePage(WIDE);
});

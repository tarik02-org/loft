import { PHONE, sizePage } from "./page.ts";
import { openApp } from "./app.ts";

import { Rejected } from "@loft/domain/error";
import { OfferId, SkillName } from "@loft/domain/Skill";
import type { FoundSkill, Skill } from "@loft/domain/Skill";
import { beforeAll, expect, it } from "vite-plus/test";
import { flushSync } from "react-dom";

// The skills of a source, as a phone has them: the list, or one of them.

// Only a conversation has a height in `layout.ts`, and what has none is scrolled nowhere.
const scrolled = new WeakMap<Element, number>();
Object.defineProperty(HTMLDivElement.prototype, "scrollTop", {
  get(this: HTMLElement) {
    return scrolled.get(this) ?? 0;
  },
  set(this: HTMLElement, top: number) {
    scrolled.set(this, top);
  },
});

const version = (digest: string) => ({ digest, commit: null, description: "Keeps notes", notes: [] });
const known = (name: string, newer: Skill["newer"] = null): Skill => ({
  name: SkillName.make(name),
  source: { _tag: "Repository", url: "https://git.example/tides/skills", ref: null, folder: name, credential: null },
  current: version("1"),
  newer,
  updatedAt: 0,
  checkedAt: 0,
  problem: null,
});
const file = (path: string) => ({ path, size: 9, isExecutable: false, digest: path });
const found = (name: string, digest = "1"): FoundSkill => ({
  ...version(digest),
  folder: name,
  name,
  files: [file("SKILL.md"), file("references/tone.md")],
  problems: [],
});

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  sizePage(PHONE);
  // The app is loaded there: a step that it has not made itself it cannot hold.
  window.history.pushState(null, "", "/?settings=skills");
  app = await openApp(["Tidewatch"], (server) => {
    server.answer("skills.list", () => [
      known("notes", version("2")),
      known("knots"),
      { ...known("charts"), source: { _tag: "Own" } },
    ]);
    server.answer("skills.servers", () => []);
    server.answer("skills.files", () => ({ current: [], newer: [] }));
    server.answer("skills.look", () => ({
      id: OfferId.make("offer"),
      skills: [found("notes", "2"), found("knots"), found("diary"), found("charts")],
    }));
  });
}, 30_000);

/** What lies on top is the last one. */
const inFront = () => [...document.querySelectorAll<HTMLElement>("[role=dialog]")].at(-1);
const named = (name: string) =>
  [...(inFront()?.querySelectorAll<HTMLElement>("button, input") ?? [])].findLast(
    (one) => (one.getAttribute("aria-label") ?? one.textContent.trim()) === name && !one.matches(":disabled"),
  );
const press = async (name: string) => {
  await app.until(`${name}, to be pressed`, () => named(name) !== undefined);
  flushSync(() => named(name)?.click());
};
const title = () => document.querySelector(`[id="${inFront()?.getAttribute("aria-labelledby") ?? ""}"]`)?.textContent;
const isTicked = (name: string) => {
  const box = named(name);
  return box instanceof HTMLInputElement ? box.checked : undefined;
};
/** The file that is in sight. */
const shown = () => inFront()?.querySelector("section")?.getAttribute("aria-label");
const list = () => inFront()?.querySelector("[data-slot=scroll-area-viewport]");

it("goes from the list to one skill and back, with all that is ticked in either", async () => {
  await press("Newer versions: 1");
  await app.until("the list", () => isTicked("Keep notes") === true);
  // A tick leads nowhere.
  await press("Import diary");
  expect([title(), isTicked("Import diary")]).toEqual(["tides/skills", true]);
  list()?.scrollTo(0, 120);

  await press("notes");
  expect(title()).toBe("notes");
  // Whoever does not see it hears where they are.
  expect(document.activeElement?.textContent).toBe("notes");
  // What does all of it is with the list alone.
  expect(named("Add 1")).toBeUndefined();
  await press("Newer version of notes");

  // As a finger from the edge or the button of the device does it.
  window.history.back();
  await app.until("the list again", () => title() === "tides/skills");
  expect(document.activeElement).toBe(named("notes"));
  expect(list()?.scrollTop).toBe(120);
  expect([isTicked("Import diary"), isTicked("Newer version of notes")]).toEqual([true, true]);

  await press("diary");
  await press("Import diary");
  await press("Back");
  expect(title()).toBe("tides/skills");
  app.server.refuse(
    "skills.choose",
    new Rejected({ reason: { _tag: "Invalid" }, detail: "notes was changed meanwhile. Look again." }),
    () => true,
  );
  await press("Update 1");
  await app.until("why not", () => inFront()?.textContent.includes("notes was changed meanwhile") === true);
  expect(isTicked("Newer version of notes")).toBe(true);
});

it("has the files of a skill from below, and one of them at a time", async () => {
  await press("diary");
  expect(shown()).toBe("SKILL.md");
  await press("2 files");
  await app.until("the files", () => named("references/tone.md9 B") !== undefined);
  await press("references/tone.md9 B");
  await app.until("the other file", () => title() === "diary" && shown() === "references/tone.md");
  await press("Back");
});

it("says in the list why a name cannot be taken, as nothing is beside it", async () => {
  await app.until("the list", () => title() === "tides/skills");
  expect(inFront()?.textContent).not.toContain("A skill with this name already exists");
  await press("Import charts");
  expect(inFront()?.textContent).toContain("A skill with this name already exists");
});

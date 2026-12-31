import type { Listed } from "@loft/client/commands/offers";
import type { FoundProject, Result } from "@loft/client/search/search";
import { projectOf, threadOf } from "@loft/domain/testing/threads";
import { SearchIcon } from "lucide-react";
import { expect, it } from "vite-plus/test";

import type { SettingsEntry } from "../src/components/search/settingsEntry.ts";
import { besideTitles, firstOf, kindsFor, targetsOf } from "@loft/client/search/targets";

const project: FoundProject = { project: projectOf("boats"), within: "" };
const setting: SettingsEntry = {
  id: "models",
  kind: "page",
  page: "models",
  icon: SearchIcon,
  title: "Models",
  place: "Settings",
  words: "",
};
/** A thread with so much of what was said in it. */
const thread = (id: string, isNamed: boolean, said: number): ReadonlyArray<Result> => {
  const hits = Array.from({ length: said }, (_, position) => ({
    place: { _tag: "Text" as const, position },
    who: "agent" as const,
    at: 0,
    snippet: { text: "tides", marks: [] },
  }));
  const found = { threadId: threadOf(id).id, isNamed, hits, more: 0 };
  return [undefined, ...hits].map((hit) => ({ thread: threadOf(id), found, hit }));
};
const NOTHING = { projects: [], threads: [], commands: [], results: [], settings: [] };
const keysOf = (results: ReadonlyArray<Result>) => targetsOf({ ...NOTHING, results }).map(({ key }) => key);
const chosenOf = (found: Partial<Parameters<typeof targetsOf>[0]>) => {
  const targets = targetsOf({ ...NOTHING, ...found });
  return targets[firstOf(targets)]?.key;
};
const listed: Listed = {
  command: { id: "tide", title: "Show the tide", group: "App", keys: [] },
  offer: { run: () => undefined, when: () => true, isInDialog: false },
};

it("has what comes later below all that is there at once", () => {
  const targets = targetsOf({
    projects: [project],
    threads: [threadOf("a")],
    commands: [listed],
    settings: [setting],
    results: [...thread("a", true, 2), ...thread("b", false, 1)],
  });
  expect(targets.map(({ _tag }) => _tag)).toEqual([
    "Project",
    "Thread",
    "Command",
    "Setting",
    ...Array.from({ length: 5 }, () => "Said"),
  ]);
  expect(new Set(targets.map(({ key }) => key)).size).toBe(targets.length);
});

it("has the kind first that something is called so in, and otherwise one's own", () => {
  const found = { projects: [project], threads: [threadOf("a")], commands: [listed], settings: [setting] };
  expect(kindsFor(found, "models").flat()[0]).toBe("Setting");
  expect(kindsFor(found, "show the").flat()[0]).toBe("Command");
  expect(kindsFor(found, "e").flat()).toEqual(["Project", "Thread", "Command", "Setting"]);
});

it("has a thread once that is only called so, and again above what was said in it", () => {
  const all = [...thread("a", true, 0), ...thread("b", true, 1), ...thread("c", true, 0)];
  const left = besideTitles(all, [threadOf("a"), threadOf("b")]);
  expect(left.map(({ thread: { id }, hit }) => [id, hit !== undefined])).toEqual([
    [threadOf("b").id, false],
    [threadOf("b").id, true],
    [threadOf("c").id, false],
  ]);
});

it("begins on what was said and not on its thread, unless something is called so", () => {
  const [inside, itself] = [thread("a", false, 1), thread("a", true, 1)];
  expect(chosenOf({ results: inside })).toBe(keysOf(inside)[1]);
  expect(chosenOf({ results: itself })).toBe(keysOf(itself)[0]);
  expect(chosenOf({ projects: [project], results: inside })).toContain("boats");
  // As the last threads are listed, with nothing looked for.
  const recent = [...thread("a", false, 0), ...thread("b", false, 0)];
  expect(chosenOf({ results: recent })).toBe(keysOf(recent)[0]);
  expect(chosenOf({ settings: [setting] })).toContain("models");
  expect(chosenOf({})).toBeUndefined();
});

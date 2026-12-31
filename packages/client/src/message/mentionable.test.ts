import { EnvironmentId } from "@loft/domain/Environment";
import { fileId } from "@loft/domain/FilePlace";
import type { Mention, MentionKind } from "@loft/domain/Mention";
import { PluginId } from "@loft/domain/Plugin";
import { RepositoryId } from "@loft/domain/Repository";
import { resolve } from "@loft/domain/Settings";
import { ZoneId } from "@loft/domain/Zone";
import { expect, it } from "vite-plus/test";

import { canMention, isCalledSo, mentionOfRow, suggested } from "#/message/mentionable.ts";
import { projectOf, threadOf } from "@loft/domain/testing/threads";
import { treesOf } from "#/projects/threadList.ts";
import { onlyIn } from "@loft/domain/Zones";

const [WORK, HOME] = [ZoneId.make("work"), ZoneId.make("home")];
const BUILDER = EnvironmentId.make("builder");
const known = {
  zones: [
    { id: WORK, name: "Work", isUsual: true, settings: {} },
    { id: HOME, name: "Home", isUsual: false, settings: {} },
  ],
  environments: [{ id: BUILDER, name: "builder", target: { _tag: "Local" } as const, zones: onlyIn(WORK) }],
  projects: [
    projectOf("bills", { zoneId: WORK, name: "Bills" }),
    projectOf("garden", { zoneId: HOME, name: "Garden" }),
    projectOf("notes", { zoneId: WORK, name: "Notes" }),
  ],
  threads: [threadOf("bills"), threadOf("roses", { projectId: projectOf("garden").id, title: "Roses" })],
  older: [],
  requests: [],
  subscriptions: [],
  waits: [],
  outcomes: [],
  equipment: [],
};
const newIn = (zoneId: ZoneId) => ({ equipment: { parentId: null, environmentIds: [], zoneId, equipment: [] } });
const within = (id: string) => ({ equipment: known.projects.find((one) => one.id === id) ?? projectOf(id) });
const at = (id: string): Mention => ({ kind: "thread", label: "", id });
const project = (id: string): Mention => ({ kind: "project", label: "", id });

it("speaks of a row by its kind and its name", () => {
  const { open } = treesOf({ ...known, settings: {} }, 1);
  expect(open.map(mentionOfRow)).toEqual(
    expect.arrayContaining([
      { kind: "project", id: "notes", label: "Notes" },
      { kind: "thread", id: "roses", label: "Roses" },
    ]),
  );
});

it("lets a message speak of what is in its zone", () => {
  expect(canMention(known, within("bills"), project("bills"))).toBe(true);
  expect(canMention(known, within("bills"), project("notes"))).toBe(true);
  expect(canMention(known, within("bills"), project("garden"))).toBe(false);
  expect(canMention(known, within("bills"), at("roses"))).toBe(false);
  expect(canMention(known, within("garden"), at("roses"))).toBe(true);
});

it("goes by the zone that a new thread will be in", () => {
  expect(canMention(known, newIn(HOME), at("roses"))).toBe(true);
  expect(canMention(known, newIn(WORK), at("roses"))).toBe(false);
  expect(canMention(known, newIn(WORK), project("bills"))).toBe(true);
});

it("has nothing against what is no project and no thread", () => {
  expect(canMention(known, within("bills"), { kind: "files", id: "bills", label: "" })).toBe(true);
  expect(canMention(known, within("bills"), { kind: "file", id: "somewhere", label: "" })).toBe(true);
});

const file = (path: string) =>
  fileId(projectOf("shop").id, { place: { _tag: "Repository", repositoryId: RepositoryId.make("r") }, path });

it("knows a mention from elsewhere by the name that Loft has for it, and none that says something else", () => {
  const all = {
    projects: [projectOf("shop", { name: "Tides" })],
    threads: [threadOf("late", { title: "Fix the login" })],
    environments: [],
    equipment: [],
  };
  const isSo = (kind: MentionKind, id: string, label: string) => isCalledSo(all, { kind, id, label });
  expect(isSo("project", projectOf("shop").id, "Tides")).toBe(true);
  expect(isSo("project", projectOf("shop").id, "Boats")).toBe(false);
  expect(isSo("thread", threadOf("late").id, "Fix the login")).toBe(true);
  expect(isSo("thread", "somewhere", "Fix the login")).toBe(false);
  expect(isSo("equipment", "ssh/tide_mill", "ssh/tide_mill")).toBe(true);
  expect(isSo("equipment", "ssh/tide_mill", "README")).toBe(false);
  expect(isSo("file", file("src/tide.ts"), "tide.ts")).toBe(true);
  expect(isSo("file", file("src/"), "src/")).toBe(true);
  expect(isSo("file", file("src/tide.ts"), "readme.md")).toBe(false);
  // Only its plugin knows how that is called.
  expect(isCalledSo(all, { plugin: PluginId.make("coding"), kind: "pull", id: "1", label: "1" })).toBe(false);
});

it("offers what is called so before what only has it, of whatever kind it is", () => {
  const all = {
    ...known,
    environments: [],
    projects: [
      projectOf("lists", { zoneId: WORK, name: "Old silpo lists" }),
      projectOf("shop", { zoneId: WORK, name: "Сільпо" }),
    ],
    threads: [threadOf("late", { projectId: projectOf("shop").id, title: "silpo is late" })],
  };
  const labels = (query: string) =>
    suggested(all, { ...newIn(WORK), project: undefined, terminals: [], settings: resolve([]) }, "@", query).map(
      ({ label }) => label,
    );
  expect(labels("silpo")).toEqual(["Сільпо", "silpo is late", "Old silpo lists"]);
  expect(labels("сільпо")).toEqual(labels("silpo"));
});

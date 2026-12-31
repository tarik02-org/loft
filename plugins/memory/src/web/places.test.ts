import type { MemoryBatchLine, MemoryScope } from "../Memory.ts";
import { MemoryId } from "../Memory.ts";
import { ProjectId } from "@loft/domain/Project";
import { ZoneId } from "@loft/domain/Zone";
import { expect, it } from "vite-plus/test";

import { describeStep, grouped, placeName } from "./places.ts";

const [home, work] = [ZoneId.make("h"), ZoneId.make("w")];
const site: MemoryScope = { _tag: "Project", zoneId: work, projectId: ProjectId.make("s") };
const app: MemoryScope = { _tag: "Repository", zoneId: work, repository: "github.com/acme/app" };
const GLOBAL: MemoryScope = { _tag: "Global" };

it("names a place, with its zone only where there are several", () => {
  const one = {
    zones: [{ id: work, name: "Work" }],
    projects: [{ id: ProjectId.make("s"), parentId: null, name: "Site" }],
    environments: [],
  };
  const two = { ...one, zones: [...one.zones, { id: home, name: "Home" }] };
  expect([site, app, GLOBAL].map((scope) => placeName(scope, one))).toEqual([
    "Site",
    "github.com/acme/app",
    "Everywhere",
  ]);
  expect([site, app, GLOBAL].map((scope) => placeName(scope, two))).toEqual([
    "Site in Work",
    "github.com/acme/app in Work",
    "Everywhere",
  ]);
  expect(placeName(site, { ...one, projects: [] })).toBe("a deleted project");
  const [shop, inside] = [ProjectId.make("shop"), { id: ProjectId.make("s"), name: "Site" }];
  const projects = [
    { id: shop, parentId: null, name: "Shop" },
    { ...inside, parentId: shop },
  ];
  expect(placeName(site, { ...one, projects })).toBe("Shop / Site");
});

it("groups places by their kind, each once", () => {
  expect(grouped([app, GLOBAL, { ...app }, site]).map(({ heading, scopes }) => [heading, scopes.length])).toEqual([
    ["All zones", 1],
    ["Projects", 1],
    ["Repositories", 1],
  ]);
});

it("says what a batch did to each memory", () => {
  const [old, renamed] = [
    { name: "old", scope: site },
    { name: "new", scope: site },
  ];
  const one = { memoryId: MemoryId.make("m"), mergedInto: null };
  const steps: MemoryBatchLine["steps"] = [
    { ...one, before: null, after: old },
    { ...one, before: old, after: old },
    { ...one, before: old, after: renamed },
    { ...one, before: old, after: { name: "old", scope: GLOBAL } },
    { ...one, before: old, after: null },
    { ...one, before: old, after: null, mergedInto: MemoryId.make("other") },
  ];
  expect(steps.map(describeStep)).toEqual([
    "Added old",
    "Changed old",
    "Changed new, before old",
    "Moved old",
    "Deleted old",
    "Merged old",
  ]);
});

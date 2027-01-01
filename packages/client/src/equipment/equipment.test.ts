import { EnvironmentId } from "@loft/domain/Environment";
import { InstanceRef } from "@loft/domain/Equipment";
import type { Level, Levels } from "@loft/domain/Equipment";
import type { Instance } from "@loft/domain/Instance";
import { resolve } from "@loft/domain/Settings";
import { ProjectId } from "@loft/domain/Project";
import { ZoneId } from "@loft/domain/Zone";
import { ALL_ZONES, onlyIn } from "@loft/domain/Zones";
import { expect, it } from "vite-plus/test";

import {
  environmentsAtFirst,
  equipmentAt,
  equippedAs,
  matching,
  placed,
  saidFor,
  whereItIs,
} from "#/equipment/equipment.ts";
import type { Written } from "#/equipment/equipment.ts";

const [work, home] = [ZoneId.make("work"), ZoneId.make("home")];
const site = ProjectId.make("site");
const instance = (ref: string, zoneIds: ReadonlyArray<ZoneId> | null, more: Partial<Instance> = {}): Instance => ({
  ref: InstanceRef.make(ref),
  kindName: "Thing",
  about: "",
  zones: zoneIds === null ? ALL_ZONES : onlyIn(...zoneIds),
  problem: null,
  usual: null,
  place: { page: "mcp", row: null },
  canBeMain: false,
  canRename: false,
  isTemporary: false,
  ...more,
});
const environment = (name: string, zoneIds: ReadonlyArray<ZoneId>) => ({
  id: EnvironmentId.make(name),
  name,
  zones: onlyIn(...zoneIds),
});
const known = {
  zones: [{ id: work }, { id: home }],
  projects: [{ id: site, zoneId: work }],
  environments: [environment("nimbus", [work]), environment("laptop", [work, home]), environment("other", [home])],
  equipment: [
    instance("env/nimbus", [work]),
    instance("env/laptop", [work, home]),
    instance("env/other", [home]),
    instance("env/temporary", [work], { isTemporary: true }),
    instance("mcp/tracker", [work], { about: "Issues of the team" }),
    instance("mcp/letters", [home]),
    instance("skill/forms", null),
  ],
};
const saying = (equipment: Levels) =>
  resolve([{ source: { kind: "global", id: null, name: "" }, settings: { equipment } }]);
const nowhere: Written = { parentId: null, environmentIds: [], zoneId: work, equipment: [] };
const seen = (at: Partial<Written>, levels: Levels = {}) =>
  Object.fromEntries(
    placed(known, { ...nowhere, ...at }, saying(levels)).map(({ instance: { ref }, standing }) => [ref, standing]),
  );

it("asks only for the environments that a person has changed", () => {
  const [first, second, third] = [EnvironmentId.make("1"), EnvironmentId.make("2"), EnvironmentId.make("3")];
  expect(equippedAs([first, second], [second, third])).toEqual({ attach: [third], detach: [first] });
  expect(equippedAs([first], [first])).toEqual({ attach: [], detach: [] });
});

it("shows what a project may have, and nothing of another zone", () => {
  expect(seen({ parentId: site, zoneId: work, environmentIds: [EnvironmentId.make("nimbus")] })).toEqual({
    "env/nimbus": "here",
    "env/laptop": "demand",
    "mcp/tracker": "demand",
    "skill/forms": "demand",
  });
});

it("counts what was brought in before there is a project, in the zone that it will be in", () => {
  const tracker = { ref: InstanceRef.make("mcp/tracker"), isHere: true, by: "person" } as const;
  expect(seen({})).toEqual({
    "env/nimbus": "demand",
    "env/laptop": "demand",
    "mcp/tracker": "demand",
    "skill/forms": "demand",
  });
  expect(seen({ equipment: [tracker] })).toMatchObject({ "mcp/tracker": "here", "env/nimbus": "demand" });
  expect(seen({ zoneId: home })).toEqual({
    "env/laptop": "demand",
    "env/other": "demand",
    "mcp/letters": "demand",
    "skill/forms": "demand",
  });
});

it("begins with the environments of its zone that are On", () => {
  const levels = saying({ "env/*": "on" });
  expect(environmentsAtFirst(known, work, levels)).toEqual(["nimbus", "laptop"]);
  expect(environmentsAtFirst(known, home, levels)).toEqual(["laptop", "other"]);
  expect(environmentsAtFirst(known, work, saying({}))).toEqual([]);
});

it("takes into another zone only what is in that too", () => {
  const words = ["mcp/tracker", "mcp/letters", "skill/forms", "mcp/gone"].map((ref) => ({
    ref: InstanceRef.make(ref),
  }));
  expect(saidFor(known, home, words).map(({ ref }) => ref)).toEqual(["mcp/letters", "skill/forms"]);
  const scoped = { equipment: [instance("skill/forms", null, { projectId: site })] };
  expect(saidFor(scoped, home, words, [site]).map(({ ref }) => ref)).toEqual(["skill/forms"]);
  expect(saidFor(scoped, home, words, [])).toEqual([]);
});

const configured = (id: string, level?: Level) => ({
  name: id,
  settings: level === undefined ? {} : { equipment: { "mcp/tracker": level } },
});

it("says where something is On, by the places that differ from those around them", () => {
  const all = {
    settings: { equipment: { "mcp/*": "off" as const } },
    policies: [],
    zones: [
      { id: work, isUsual: true, ...configured("work", "demand") },
      { id: home, isUsual: false, ...configured("home") },
    ],
    projects: [
      { id: site, parentId: null, zoneId: work, ...configured("site", "on") },
      { id: ProjectId.make("app"), parentId: null, zoneId: work, ...configured("app") },
    ],
  };
  expect(whereItIs(all, instance("mcp/tracker", [work]))).toBe("Off · On demand in zone work · On in project site");
  expect(whereItIs(all, instance("mcp/tracker", null, { projectId: ProjectId.make("app") }))).not.toContain(
    "project site",
  );
  expect(whereItIs(all, instance("mcp/letters", [home]))).toBe("Off");
});

it("finds by the ref, the kind and what it is for", () => {
  const all = known.equipment.map((one) => ({ instance: one }));
  expect(matching(all, "TEAM issues").map(({ instance: { ref } }) => ref)).toEqual(["mcp/tracker"]);
  expect(matching(all, "mcp").map(({ instance: { ref } }) => ref)).toEqual(["mcp/tracker", "mcp/letters"]);
});

it("indexes settings rows once for all level controls on a page", () => {
  let reads = 0;
  const equipment = Array.from({ length: 1000 }, (_, index) => {
    const one = instance(`mcp/${index}`, null, { place: { page: "mcp", row: String(index) } });
    return {
      ...one,
      get place() {
        reads++;
        return one.place;
      },
    };
  });
  for (let index = 900; index < 1000; index++) {
    expect(equipmentAt(equipment, "mcp", String(index))).toBe(equipment[index]);
  }
  expect(reads).toBeLessThanOrEqual(equipment.length);
  expect(equipmentAt(equipment.slice(0, 900), "mcp", "999")).toBeUndefined();
});

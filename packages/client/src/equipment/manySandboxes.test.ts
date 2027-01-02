import { EnvironmentId, EnvironmentName } from "@loft/domain/Environment";
import type { Machine } from "@loft/domain/Machine";
import { ProjectId } from "@loft/domain/Project";
import { TemplateId, TemplateName } from "@loft/domain/Template";
import type { MachineSpec } from "@loft/domain/Template";
import { ALL_ZONES } from "@loft/domain/Zones";
import { expect, it } from "vite-plus/test";

import { isThere, lossesOf, makesSense, meaningOf, takenBy, whyWaiting } from "#/equipment/manySandboxes.ts";
import type { ManyTo } from "#/equipment/manySandboxes.ts";
import { inOrder, sandboxesOf } from "#/equipment/sandboxes.ts";
import { box } from "../testing/machineKit.ts";

const TIDES = ProjectId.make("tides");
const SPEC: MachineSpec = { ...box().spec, folders: ["~/work"] };
const template = { ...SPEC, id: TemplateId.make("node"), name: TemplateName.make("node"), zones: ALL_ZONES };
const made = (machines: Readonly<Record<string, Partial<Machine>>>) =>
  sandboxesOf({
    environments: Object.keys(machines).map((name) => ({
      id: EnvironmentId.make(name),
      name: EnvironmentName.make(name),
      target: { _tag: "Made", templateId: template.id },
      zones: ALL_ZONES,
    })),
    machines: Object.entries(machines).map(([name, change]) =>
      box({ environmentId: EnvironmentId.make(name), spec: SPEC, ...change }),
    ),
    projects: [{ id: TIDES, name: "Tides" }],
    templates: [template],
    providers: [],
  }).filter(isThere);

const ASLEEP = { state: "cold", wanted: "cold", unsaved: [] } as const;
const ARCHIVED = { state: "archived", wanted: "archived", unsaved: [] } as const;

it("offers for each only what changes something of it", () => {
  const all = made({
    awake: {},
    asleep: ASLEEP,
    archived: ARCHIVED,
    kept: { ...ASLEEP, kept: true, projectId: TIDES },
    // Without a project it is only there because it is kept.
    alone: { ...ASLEEP, kept: true },
    older: { ...ASLEEP, spec: { ...SPEC, image: "debian:13" }, fromTemplate: { ...SPEC, image: "debian:13" } },
    away: { ...ASLEEP, isAway: true },
    waiting: { ...ASLEEP, queued: { to: "archived", refused: null } },
    refused: { ...ASLEEP, queued: { to: "archived", refused: "It was woken" } },
    going: { ...ASLEEP, wanted: "deleted" },
  });
  const those = (to: ManyTo) =>
    all
      .filter((one) => makesSense(to, one))
      .map(({ environment }) => environment.name)
      .toSorted();
  expect(those("archived")).toEqual(["alone", "asleep", "awake", "kept", "older", "refused"]);
  expect(those("cold")).toEqual(["awake"]);
  expect(those("released")).toEqual(["kept"]);
  expect(those("kept")).toEqual(["archived", "asleep", "awake", "away", "older", "refused", "waiting"]);
  expect(those("renewed")).toEqual(["older"]);
  expect(those("deleted")).toHaveLength(9);
});

it("says what those wait for that go one at a time", () => {
  const { archived, deleted } = {
    archived: made({ one: { ...ASLEEP, queued: { to: "archived", refused: null } } }),
    deleted: made({ one: { ...ASLEEP, queued: { to: "deleted", refused: null } } }),
  };
  const room = { since: 0, until: null, archived: 3, bytes: 0, stuck: null };
  const server = { id: SPEC.provider, name: "pier" };
  expect(whyWaiting(archived, [{ ...server, room }])).toBe("one at a time while the disk of pier is almost full");
  expect(whyWaiting(deleted, [{ ...server, room }])).toBeUndefined();
  expect(whyWaiting(archived, [{ ...server, room: { ...room, until: 1 } }])).toBeUndefined();
  expect(whyWaiting(archived, [server])).toBeUndefined();
});

it("names what would be lost, and whose", () => {
  const left = { path: "~/work/app", hasChanges: true, unpushed: 2 };
  const all = made({
    left: { ...ASLEEP, projectId: TIDES, unsaved: [left] },
    unknown: { state: "cold", wanted: "cold" },
    unread: { ...ASLEEP, unsaved: [{ path: "~/work/big", hasChanges: false, unpushed: null }] },
    // Its server is not there, and it was awake as that went.
    away: { isAway: true },
    going: { wanted: "cold" },
    clean: { ...ASLEEP, kept: true },
    alone: {
      ...ASLEEP,
      unsaved: [{ path: "~/work/notes", hasChanges: false, unpushed: 0, hasNoRemote: true }],
    },
    awake: { projectId: TIDES },
  });
  const known = { atWork: new Set([TIDES]), templates: [template] };
  const named = (to: ManyTo) =>
    lossesOf(to, all, known).map(({ says, of }) =>
      [says.split(/[ :]/).slice(0, 2).join(" ")].concat(of.map(({ name }) => name)),
    );
  const WORK = ["With work", "Tides · left"];
  const rest = [
    ["Their projects", "Tides · awake", "Tides · left"],
    ["Awake now", "Tides · awake"],
  ];
  const unknown = ["Loft doesn't", "away", "going", "unknown", "unread"];
  expect(named("archived")).toEqual([WORK, unknown, ...rest]);
  // An archive has it too.
  expect(named("deleted")).toEqual([WORK, ["With repositories", "alone"], unknown, ["You keep", "clean"], ...rest]);
  expect(lossesOf("deleted", all, known)[2]?.of.map(({ detail }) => detail)).toEqual(["", "", "", "~/work/big"]);
  expect(lossesOf("archived", all, known)[0]?.of[0]?.detail).toBe(
    "~/work/app: changes not committed, 2 branches not pushed",
  );
  // Its programs go on once it wakes.
  expect(named("cold")).toEqual([rest[0]]);
  expect(named("kept")).toEqual([]);
  expect(meaningOf("archived", all)).toContain("Only ~/work is kept");
});

it("tells apart who is made anew by an update, as only that loses something", () => {
  const before = { ...SPEC, image: "debian:13" };
  const all = made({
    larger: { ...ASLEEP, spec: { ...SPEC, cpus: 2 }, fromTemplate: { ...SPEC, cpus: 2 } },
    anew: { ...ASLEEP, spec: before, fromTemplate: before },
    archived: { ...ARCHIVED, spec: before, fromTemplate: before },
  });
  expect(lossesOf("renewed", all, { atWork: new Set(), templates: [template] })).toMatchObject([
    { of: [{ name: "anew", detail: "~/work" }] },
  ]);
});

it("counts the room of those that take some, and puts the largest first within each group", () => {
  const GB = 1024 ** 3;
  const all = made({
    small: { ...ASLEEP, takes: GB },
    large: { ...ASLEEP, takes: 37 * GB },
    awake: { takes: 2 * GB },
    archived: ARCHIVED,
  });
  expect(takenBy(all)).toEqual({ bytes: 40 * GB, isAll: true });
  expect(takenBy([...all, ...made({ silent: ASLEEP })])).toMatchObject({ isAll: false });
  expect(inOrder(all, "size").map(({ environment }) => environment.name)).toEqual([
    "awake",
    "large",
    "small",
    "archived",
  ]);
});

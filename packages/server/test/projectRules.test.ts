import type { ProjectId } from "@loft/domain/Project";
import { ZoneId } from "@loft/domain/Zone";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Struct from "effect/Struct";

import { ofTool } from "./support/policies.ts";
import { makeProjectsHere } from "./support/kits/projectsHere.ts";

const line = (name: string) => ofTool(`loft/${name}`, "never");
const OUTSIDE = { _tag: "Rejected", reason: { _tag: "OutsideZone" } };

it.effect("lets a project have only what is in its zone, and stays in it with nothing of that left", () =>
  Effect.gen(function* () {
    const { projects, zone, project, environment } = yield* makeProjectsHere;
    const [one, two] = [yield* zone, yield* zone];
    const [mine, theirs, shared] = [yield* environment(one), yield* environment(two), yield* environment(one, two)];
    const { id } = yield* project(one);
    const { environmentIds, zoneId } = yield* projects.equip(id, { attach: [mine.id, shared.id] });
    // As if somebody had asked for it, which nothing is left of in a database.
    const refused = yield* Effect.flip(projects.equip((yield* project(one)).id, { attach: [theirs.id] }));
    yield* projects.equip(id, { detach: [mine.id, shared.id] });
    const later = yield* Effect.flip(projects.bring(id, { by: "agent", environmentIds: [theirs.id] }));
    expect([new Set(environmentIds), zoneId]).toEqual([new Set([mine.id, shared.id]), one]);
    expect(refused).toMatchObject(OUTSIDE);
    expect(refused.message).toContain(theirs.ref);
    expect(later).toMatchObject(OUTSIDE);
    expect((yield* projects.get(id)).zoneId).toBe(one);
  }),
);

it.effect("begins a project in the zone that is said, or in that of what it is inside of, or in the usual one", () =>
  Effect.gen(function* () {
    const { projects, zone, project, environment } = yield* makeProjectsHere;
    const [usual, other] = [yield* zone, yield* zone];
    const theirs = yield* environment(other);
    const begin = (more: Partial<Parameters<typeof projects.create>[0]> = {}) =>
      projects.create({ parentId: null, environmentIds: [], ...more });
    const said = yield* begin({ zoneId: other });
    const inside = yield* begin({ parentId: said.id });
    expect([said.zoneId, inside.zoneId, (yield* begin()).zoneId]).toEqual([other, other, usual]);
    expect((yield* begin({ parentId: said.id, zoneId: other })).zoneId).toBe(other);
    // The same for one that has no thread.
    expect([(yield* project(other)).zoneId, (yield* project()).zoneId]).toEqual([other, usual]);
    expect((yield* project(null, { parentId: said.id })).zoneId).toBe(other);
    // What it begins with chooses no zone.
    expect(yield* Effect.flip(begin({ environmentIds: [theirs.id] }))).toMatchObject(OUTSIDE);
    expect(yield* Effect.flip(begin({ parentId: said.id, zoneId: usual }))).toMatchObject(OUTSIDE);
    const gone = ZoneId.make(crypto.randomUUID());
    expect(yield* Effect.flip(begin({ zoneId: gone }))).toMatchObject({ _tag: "NotFound", entity: "Zone" });
  }),
);

it.effect("attaches and detaches only what a person says, whatever else was brought in since they looked", () =>
  Effect.gen(function* () {
    const { projects, zone, environment } = yield* makeProjectsHere;
    const zoneId = yield* zone;
    const [first, second, third] = [yield* environment(zoneId), yield* environment(zoneId), yield* environment(zoneId)];
    const { id } = yield* projects.create({ parentId: null, environmentIds: [first.id] });
    // Somebody else attaches one, while another person only sees the first.
    yield* projects.bring(id, { by: "agent", environmentIds: [second.id] });
    const { environmentIds } = yield* projects.equip(id, { attach: [third.id], detach: [first.id] });
    expect(new Set(environmentIds)).toEqual(new Set([second.id, third.id]));
  }),
);

it.effect("has nothing more of an environment that has left the zone", () =>
  Effect.gen(function* () {
    const { projects, zone, environment, putInto } = yield* makeProjectsHere;
    const [one, two] = [yield* zone, yield* zone];
    const env = yield* environment(one);
    const { id } = yield* projects.create({ parentId: null, environmentIds: [env.id], zoneId: one });
    const names = Effect.map(projects.equipped(id), ({ environments }) => environments.map(({ name }) => name));
    const before = yield* names;
    yield* putInto(env.id, two);
    expect([before, yield* names]).toEqual([[env.name], []]);
  }),
);

it.effect("hears what policies say of it, of what it is inside of, of its zone and of all", () =>
  Effect.gen(function* () {
    const { projects, zone, project, sayPolicy } = yield* makeProjectsHere;
    const [zoneId, other] = [yield* zone, yield* zone];
    const top = yield* project(zoneId);
    const [inside, beside] = [yield* project(null, { parentId: top.id }), yield* project(other)];
    yield* sayPolicy({ _tag: "Project", projectId: top.id }, line("top"));
    yield* sayPolicy({ _tag: "Zone", zoneId }, line("zone"));
    yield* sayPolicy({ _tag: "Everywhere" }, line("all"));
    const heard = Effect.fnUntraced(function* (id: ProjectId) {
      const said = yield* projects.saidIn(id);
      return ["top", "zone", "all"].filter((name) => JSON.stringify(said).includes(`loft/${name}`));
    });
    expect(yield* heard(inside.id)).toEqual(["top", "zone", "all"]);
    expect(yield* heard(beside.id)).toEqual(["all"]);
  }),
);

it.effect("takes a whole tree to another zone, unless something of it is not there", () =>
  Effect.gen(function* () {
    const { projects, zone, project, environment } = yield* makeProjectsHere;
    const [a, b] = [yield* zone, yield* zone];
    const top = yield* project(a);
    const first = yield* project(null, { parentId: top.id, name: "First" });
    const [both, only] = [yield* environment(a, b), yield* environment(a)];
    yield* projects.equip(first.id, { attach: [both.id, only.id] });
    const refused = yield* Effect.flip(projects.enter(top.id, b));
    yield* projects.equip(first.id, { detach: [only.id] });
    const inside = yield* Effect.flip(projects.enter(first.id, b));
    yield* projects.enter(top.id, b);
    expect(refused).toMatchObject(OUTSIDE);
    expect(refused.message).toContain(`“First” has ${only.ref}`);
    expect(refused.message).not.toContain(both.ref);
    expect(inside).toMatchObject({ _tag: "Rejected", reason: { _tag: "Invalid" } });
    expect((yield* projects.list).map(({ zoneId }) => zoneId)).toEqual([b, b]);
  }),
);

it.effect("tells what comes and goes with another parent, whose rules hold from then on", () =>
  Effect.gen(function* () {
    const { projects, zone, project, previewMove, sayIn, saySettings } = yield* makeProjectsHere;
    // The last one cannot be removed, so there always is one.
    yield* zone;
    // How things are arranged beside threads is no rule that a move would change.
    yield* saySettings({ glance: { order: [], hidden: ["cost"] } });
    const from = yield* project(null, {
      name: "from",
      settings: { instructions: "Of from.", plugins: { memory: false }, glance: { order: ["works"], hidden: [] } },
    });
    const to = yield* project(null, { name: "to", settings: { instructions: "Of to." } });
    const { id } = yield* project(null, { parentId: from.id });
    const instructions = Effect.map(projects.equipped(id), ({ settings }) =>
      settings.instructions.map(({ value }) => value),
    );
    const before = yield* instructions;
    const preview = yield* previewMove(id, to.id);
    yield* projects.move(id, to.id);
    yield* sayIn(to.id, { instructions: "Of to, later." });
    const cycle = yield* Effect.flip(projects.move(to.id, id));
    expect(before).toEqual(["Of from."]);
    expect(Struct.pick(preview, ["problem", "comes", "goes"])).toMatchObject({
      problem: null,
      comes: [{ setting: "instructions", value: "Of to.", source: { name: "to" } }],
      goes: [
        { setting: "instructions", value: "Of from.", source: { name: "from" } },
        { setting: "plugins", name: "memory", value: false },
      ],
    });
    expect(yield* instructions).toEqual(["Of to, later."]);
    expect(cycle).toMatchObject({ _tag: "Rejected", reason: { _tag: "Invalid" } });
    expect((yield* previewMove(to.id, id)).problem).toContain("inside itself");
  }),
);

it.effect("keeps its zone at the top, and goes to another one without what is not there", () =>
  Effect.gen(function* () {
    const { projects, zone, project, environment, previewMove } = yield* makeProjectsHere;
    const [a, b] = [yield* zone, yield* zone];
    const [inA, inB] = [yield* project(a), yield* project(b)];
    const env = yield* environment(a);
    const { id } = yield* projects.create({ parentId: inA.id, environmentIds: [env.id] });
    const inside = yield* project(null, { parentId: id });
    const zoneOf = (one: ProjectId) => Effect.map(projects.get(one), ({ zoneId }) => zoneId);
    const refused = yield* Effect.flip(projects.move(id, inB.id));
    const told = yield* previewMove(id, inB.id);
    yield* projects.move(id, null);
    const atTheTop = yield* zoneOf(id);
    yield* projects.equip(id, { detach: [env.id] });
    yield* projects.move(id, inB.id);
    expect(refused).toMatchObject(OUTSIDE);
    expect(told.problem).toContain(env.ref);
    expect(told.zone).toEqual({ from: a, to: b });
    expect(atTheTop).toBe(a);
    expect(yield* Effect.forEach([id, inside.id, inB.id], zoneOf)).toEqual([b, b, b]);
  }),
);

it.effect("makes a parent for what is moved, once however often it is asked for", () =>
  Effect.gen(function* () {
    const { projects, zone, project } = yield* makeProjectsHere;
    const [, zoneId] = [yield* zone, yield* zone];
    const top = yield* project(zoneId);
    const { id } = yield* project(null, { parentId: top.id });
    const alone = yield* projects.move(id, null, "Boats");
    const first = yield* projects.get(alone.parentId ?? top.id);
    const newId = crypto.randomUUID();
    const inside = yield* projects.move(id, top.id, "Boats", newId);
    yield* projects.move(id, null);
    // The answer was lost, and the person has moved it since.
    const again = yield* projects.move(id, top.id, "Boats", newId);
    expect(first).toMatchObject({ name: "Boats", isNamed: true, parentId: null, zoneId });
    expect(inside.parentId).toBe(newId);
    expect(yield* projects.get(inside.parentId ?? top.id)).toMatchObject({ name: "Boats", parentId: top.id });
    expect(again.parentId).toBeNull();
    expect(yield* projects.list).toHaveLength(4);
  }),
);

it.effect("puts those inside one up one place, and removes none that others are inside of", () =>
  Effect.gen(function* () {
    const { projects, project, zone } = yield* makeProjectsHere;
    yield* zone;
    const top = yield* project(null, { settings: { instructions: "Top." } });
    const middle = yield* project(null, { parentId: top.id, settings: { instructions: "Middle." } });
    const { id } = yield* project(null, { parentId: middle.id });
    const refused = yield* Effect.flip(projects.remove([middle.id]));
    yield* projects.lift(middle.id);
    yield* projects.remove([middle.id]);
    const { parents, settings } = yield* projects.equipped(id);
    expect(refused).toMatchObject({ _tag: "Rejected", reason: { _tag: "InUse" } });
    expect(parents.map((one) => one.id)).toEqual([top.id]);
    expect(settings.instructions.map(({ value }) => value)).toEqual(["Top."]);
  }),
);

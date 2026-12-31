import { ModelId } from "@loft/domain/Model";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import type { Dreams } from "../src/Dream.ts";
import { DREAM } from "../src/Memory.ts";
import { makeDreamHost } from "./dreamHost.ts";
import { GLOBAL } from "./memoryStoreContract.ts";

const over = (state: Effect.Effect<Dreams>) =>
  state.pipe(waitUntil("all dreams to end", ({ working, waiting }) => working + waiting === 0));

it.effect("begins one for each place where something has changed, and none a second time", () =>
  Effect.gen(function* () {
    const { dreaming, zone, project, projects, remember, run, working, settle, begun } = yield* makeDreamHost;
    const zoneId = yield* zone("Coast");
    const harbour = yield* project(zoneId, "Harbour");
    yield* TestClock.adjust("1 minute");
    yield* remember("tide", harbour.scope);
    yield* remember("zone", { _tag: "Zone", zoneId });
    yield* remember("all", GLOBAL);
    // Two have nothing to be merged with.
    yield* remember("few", (yield* project(zoneId, "Pier")).scope, 2);
    const changed = [yield* dreaming.changed, yield* dreaming.everywhere(null)];
    const twice = yield* dreaming.everywhere(null);
    yield* run;
    const all = yield* working(3);
    yield* settle(all);
    yield* over(dreaming.state);
    const said = Object.fromEntries(all.map((one) => [one.title, one.with]));
    expect(changed).toEqual([3, 3]);
    expect(twice).toBe(0);
    expect(Object.keys(said).toSorted()).toEqual(["Dream: Coast", "Dream: Harbour", "Dream: everywhere"]);
    expect(said["Dream: Harbour"]).toMatchObject({ isQuiet: true, model: null, option: DREAM.name });
    expect(said["Dream: Harbour"]?.asking.text).toContain("the project Harbour, with the scope `parent`");
    expect(said["Dream: Coast"]?.asking.text).toContain("those with the scope `zone`");
    expect(said["Dream: everywhere"]?.asking.text).toContain("all that are global");
    // It sees the place from inside, and what is global from a project that sees nothing else.
    const parents = all.map((one) => [one.title, projects.get(one.projectId)?.parentId]);
    expect(Object.fromEntries(parents)).toMatchObject({ "Dream: Harbour": harbour.id, "Dream: everywhere": null });
    expect([yield* dreaming.changed, yield* dreaming.everywhere(null)]).toEqual([0, 0]);
    expect(yield* begun).toHaveLength(3);
  }),
);

it.effect("goes on in the same project where somebody else has changed a memory since", () =>
  Effect.gen(function* () {
    const { dreaming, project, remember, change, run, working, settle } = yield* makeDreamHost;
    yield* TestClock.adjust("1 minute");
    yield* remember("rope", (yield* project(null, "Harbour")).scope);
    const work = { model: ModelId.make("demo/echo"), effort: null };
    yield* dreaming.everywhere(work);
    yield* run;
    const first = yield* working(1);
    yield* TestClock.adjust("1 minute");
    const [dream] = first;
    // What it has changed itself is nothing new.
    yield* change("rope-0", dream?.id);
    yield* settle(first);
    yield* over(dreaming.state);
    const own = yield* dreaming.changed;
    yield* change("rope-1");
    const others = yield* dreaming.everywhere(null);
    const second = yield* working(1);
    expect([own, others]).toEqual([0, 1]);
    expect([...first, ...second].map((one) => one.with.model)).toEqual([work.model, null]);
    expect(second[0]?.id).not.toBe(dream?.id);
    expect(second[0]?.projectId).toBe(dream?.projectId);
  }),
);

it.effect("leaves out a project where agents have no memory", () =>
  Effect.gen(function* () {
    const { dreaming, project, remember } = yield* makeDreamHost;
    yield* TestClock.adjust("1 minute");
    yield* remember("silent", (yield* project(null, "Silent", { hasMemory: false })).scope);
    expect(yield* dreaming.changed).toBe(0);
  }),
);

it.effect("says why it did not begin, and begins once that is mended", () =>
  Effect.gen(function* () {
    const { dreaming, project, remember, run, refuse, working, settle } = yield* makeDreamHost;
    yield* TestClock.adjust("1 minute");
    yield* remember("net", (yield* project(null, "Harbour")).scope);
    yield* refuse("The provider demo is turned off here");
    yield* dreaming.everywhere(null);
    yield* run;
    const { problem } = yield* dreaming.state.pipe(waitUntil("a problem", (state) => state.problem !== null));
    yield* refuse(undefined);
    const again = yield* dreaming.everywhere(null);
    yield* settle(yield* working(1));
    expect(problem).toBe("The provider demo is turned off here");
    expect(again).toBe(1);
    expect((yield* over(dreaming.state)).problem).toBeNull();
  }),
);

it.effect("has five at work at once, beside those that wait for the person", () =>
  Effect.gen(function* () {
    const { dreaming, project, remember, run, working, settle, ask, begun } = yield* makeDreamHost;
    yield* TestClock.adjust("1 minute");
    for (const name of ["a", "b", "c", "d", "e", "f", "g"]) {
      yield* remember(name, (yield* project(null, name)).scope);
    }
    yield* dreaming.everywhere(null);
    yield* run;
    const [first, second] = yield* working(5);
    const { waiting } = yield* dreaming.state;
    yield* ask(...(first === undefined ? [] : [first]));
    yield* working(6);
    yield* settle(second === undefined ? [] : [second]);
    yield* begun.pipe(waitUntil("the last one", (all) => all.length === 7));
    expect(waiting).toBe(2);
    expect(yield* dreaming.state).toMatchObject({ working: 6, waiting: 0 });
  }),
);

it.effect("begins by itself at night, in the time zone of who has said so, and not any more once it is off", () =>
  Effect.gen(function* () {
    const { dreaming, project, remember, run, working, settle, begun } = yield* makeDreamHost;
    const timeZone = "Asia/Tokyo";
    const hourOf = (at: number | null) => DateTime.toParts(DateTime.makeZonedUnsafe(at ?? 0, { timeZone })).hour;
    yield* TestClock.adjust("1 minute");
    yield* run;
    yield* dreaming.plan({ every: "night", timeZone });
    const { nextAt } = yield* dreaming.state;
    yield* remember("moon", (yield* project(null, "Harbour")).scope);
    const early = yield* begun;
    yield* TestClock.setTime((nextAt ?? 0) + 1000);
    // It looks by itself, whatever else happens.
    yield* settle(yield* working(1));
    const after = yield* over(dreaming.state);
    yield* dreaming.plan(null);
    expect(hourOf(nextAt)).toBe(3);
    expect(early).toEqual([]);
    expect(after.lastAt).toBeGreaterThanOrEqual(nextAt ?? Infinity);
    expect((after.nextAt ?? 0) - (nextAt ?? 0)).toBe(24 * 60 * 60_000);
    expect(yield* dreaming.changed).toBe(0);
    expect(yield* dreaming.state).toMatchObject({ plan: null, nextAt: null });
  }),
);

it.effect("begins one in a place for a person, which is no other one's any more", () =>
  Effect.gen(function* () {
    const { dreaming, project, remember, begun } = yield* makeDreamHost;
    const { id: parentId, scope } = yield* project(null, "Harbour");
    yield* TestClock.adjust("1 minute");
    yield* remember("lamp", scope);
    yield* TestClock.adjust("1 minute");
    const newId = crypto.randomUUID();
    const threadId = yield* dreaming.at({ parentId, environmentIds: [] }, null, newId);
    const [one] = yield* begun;
    expect(one).toMatchObject({ id: threadId, title: "Dream" });
    // A person looks on, so it is as any other thread of theirs.
    expect(one?.with.isQuiet).toBeUndefined();
    expect(yield* dreaming.begunBy(newId)).toBe(threadId);
    expect(yield* dreaming.changed).toBe(0);
  }),
);

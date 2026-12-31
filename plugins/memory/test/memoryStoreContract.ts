import { CallId } from "@loft/domain/CallId";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import type { Reference } from "@loft/domain/Reference";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { MemoryBatchId, MemoryId } from "../src/Memory.ts";
import type { MemoryScope, MemoryState, MemoryStep } from "../src/Memory.ts";
import type { Reach } from "../src/server/Memories.ts";
import { MemoryStore } from "../src/server/MemoryStore.ts";
import type { NewBatch } from "../src/server/MemoryStore.ts";

/** Places that memories are for, and threads that remember. */
export class MemoryGround extends Context.Service<
  MemoryGround,
  {
    readonly zone: Effect.Effect<ZoneId>;
    readonly project: Effect.Effect<ProjectId>;
    readonly environment: Effect.Effect<EnvironmentId>;
    readonly thread: Effect.Effect<ThreadId>;
    /** Has time go by for what is stored. */
    readonly pass: (days: number) => Effect.Effect<void>;
  }
>()("@loft/plugin-memory/test/MemoryGround") {}

export const GLOBAL: MemoryScope = { _tag: "Global" };
const newId = () => MemoryId.make(crypto.randomUUID());
export const stateOf = (name: string, scope: MemoryScope, more: Partial<MemoryState> = {}): MemoryState => ({
  version: 1,
  name,
  description: `About ${name}`,
  type: "project",
  body: `All of ${name}.`,
  scope,
  origins: [],
  isPinned: false,
  ...more,
});
/** That one comes to be. */
export const made = (
  name: string,
  scope: MemoryScope,
  more?: Partial<MemoryState>,
): MemoryStep & { after: MemoryState } => ({
  memoryId: newId(),
  before: null,
  after: stateOf(name, scope, more),
  mergedInto: null,
});
/** Has a store do these together, and answers with the batch. */
export const write = Effect.fnUntraced(function* (steps: ReadonlyArray<MemoryStep>, more: Partial<NewBatch> = {}) {
  const batch = { id: MemoryBatchId.make(crypto.randomUUID()), message: "Tides", by: undefined, undoes: null, ...more };
  yield* (yield* MemoryStore).write({ ...batch, steps });
  return batch.id;
});
const placeOf = (projectId: ProjectId, zoneId: ZoneId, more: Partial<Reach["zone"]> = {}): Reach => ({
  own: { id: projectId, name: "own" },
  parents: [],
  zone: { id: zoneId, repositories: [], allRepositories: [], environments: [], ...more },
});

const at = (projectId: ProjectId, zoneId: ZoneId): MemoryScope => ({ _tag: "Project", zoneId, projectId });

/** What a store of memories promises, wherever it keeps them. */
export const memoryStoreContract = <E>(where: Layer.Layer<MemoryStore | MemoryGround, E>) => {
  layer(where)("a store of memories", (it) => {
    const namesIn = Effect.fnUntraced(function* (reach: Reach) {
      return (yield* (yield* MemoryStore).find({ reach })).map(({ name }) => name).toSorted();
    });

    it.effect("finds what applies at a place, and nothing of another zone", () =>
      Effect.gen(function* () {
        const ground = yield* MemoryGround;
        const [zoneId, other] = [yield* ground.zone, yield* ground.zone];
        const [projectId, beside, environmentId] = [
          yield* ground.project,
          yield* ground.project,
          yield* ground.environment,
        ];
        const repository = "github.com/acme/app";
        const tag = crypto.randomUUID();
        const steps = [zoneId, other].flatMap((zone, nth) => [
          made(`${tag} zone ${nth}`, { _tag: "Zone", zoneId: zone }),
          made(`${tag} repository ${nth}`, { _tag: "Repository", zoneId: zone, repository }),
          made(`${tag} environment ${nth}`, { _tag: "Environment", zoneId: zone, environmentId }),
          made(`${tag} project ${nth}`, { _tag: "Project", zoneId: zone, projectId }),
        ]);
        yield* write([
          ...steps,
          made(`${tag} global`, GLOBAL),
          made(`${tag} beside`, { _tag: "Project", zoneId, projectId: beside }),
        ]);
        const ours = (reach: Reach) =>
          Effect.map(namesIn(reach), (all) =>
            all.flatMap((name) => (name.startsWith(tag) ? [name.slice(tag.length + 1)] : [])),
          );
        const whole = {
          allRepositories: [repository],
          environments: [{ id: environmentId, name: "nimbus" }],
        };
        expect(yield* ours(placeOf(projectId, zoneId, whole))).toEqual([
          "environment 0",
          "global",
          "project 0",
          "repository 0",
          "zone 0",
        ]);
        expect(yield* ours(placeOf(projectId, zoneId))).toEqual(["global", "project 0", "zone 0"]);
        const untold: Reach = { ...placeOf(projectId, zoneId), isTold: ({ _tag }) => _tag === "Zone" };
        expect(yield* ours(untold)).toEqual(["zone 0"]);
      }),
    );

    it.effect("reads by ID and by name, pinned ones first, then those that were used last", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* MemoryStore, yield* MemoryGround];
        const zone: MemoryScope = { _tag: "Zone", zoneId: yield* ground.zone };
        const [one, two, three] = [made("one", zone), made("two", zone), made("three", zone)];
        for (const step of [one, two, three]) {
          yield* write([step]);
          yield* ground.pass(1);
        }
        const ids = [one, two, three].map(({ memoryId }) => memoryId);
        const names = Effect.map(store.read({ ids }), (all) => all.map(({ name }) => name));
        const atFirst = yield* names;
        yield* store.noteRead([one.memoryId]);
        yield* store.noteRead([one.memoryId]);
        const wasRead = yield* names;
        const pinned = [yield* store.pin(two.memoryId, true), yield* store.pin(newId(), true)];
        const [read] = yield* store.locked({ ids: [one.memoryId] });
        const both = yield* store.read({ ids: [one.memoryId], names: ["two", "nothing"], reach: undefined });
        expect(atFirst).toEqual(["three", "two", "one"]);
        expect(wasRead).toEqual(["one", "three", "two"]);
        expect(yield* names).toEqual(["two", "one", "three"]);
        expect(pinned).toEqual([true, false]);
        expect(read).toMatchObject({ ...one.after, id: one.memoryId, readCount: 2, isByAgent: false, threadId: null });
        expect(both.filter(({ id }) => ids.includes(id)).map(({ name }) => name)).toEqual(["two", "one"]);
        expect((yield* store.called(["three"])).filter(({ id }) => id === three.memoryId)).toEqual([
          { id: three.memoryId, name: "three", version: 1, scope: zone },
        ]);
      }),
    );

    it.effect("does the steps of a batch together, also where one takes the name of another", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* MemoryStore, yield* MemoryGround];
        const zone: MemoryScope = { _tag: "Zone", zoneId: yield* ground.zone };
        const threadId = yield* ground.thread;
        const [one, two, gone] = [made("one", zone), made("two", zone, { isPinned: true }), made("gone", zone)];
        const begun = yield* write([one, two, gone]);
        const by = { threadId, callId: CallId.make("call") };
        const steps: ReadonlyArray<MemoryStep> = [
          {
            memoryId: one.memoryId,
            before: one.after,
            after: { ...one.after, name: "two", version: 2 },
            mergedInto: null,
          },
          {
            memoryId: two.memoryId,
            before: two.after,
            after: { ...two.after, name: "one", version: 2 },
            mergedInto: null,
          },
          { memoryId: gone.memoryId, before: gone.after, after: null, mergedInto: one.memoryId },
          made("gone", GLOBAL, { name: `gone ${threadId}` }),
        ];
        const id = yield* write(steps, { by, message: "Swap" });
        const now = yield* store.read({ ids: [one, two, gone].map(({ memoryId }) => memoryId) });
        const batch = yield* store.batch(id);
        const lines = (yield* store.history(1000)).filter((line) => line.id === id || line.id === begun);
        expect(now.map(({ id: of, name, version, isByAgent }) => [of, name, version, isByAgent])).toEqual([
          [two.memoryId, "one", 2, true],
          [one.memoryId, "two", 2, true],
        ]);
        expect(batch).toMatchObject({ id, message: "Swap", isByAgent: true, threadId, isUndone: false, steps });
        expect(yield* store.batchOf(by)).toEqual(batch);
        expect(yield* store.batchOf({ ...by, callId: CallId.make("other") })).toBeUndefined();
        expect(lines.map(({ message }) => message)).toEqual(["Swap", "Tides"]);
        expect(lines[0]?.steps.slice(1, 3)).toEqual([
          {
            memoryId: two.memoryId,
            before: { name: "two", scope: zone },
            after: { name: "one", scope: zone },
            mergedInto: null,
          },
          {
            memoryId: gone.memoryId,
            before: { name: "gone", scope: zone },
            after: null,
            mergedInto: one.memoryId,
          },
        ]);
      }),
    );

    it.effect("writes nothing of a batch where a name is taken, nor that of a call a second time", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* MemoryStore, yield* MemoryGround];
        const zone: MemoryScope = { _tag: "Zone", zoneId: yield* ground.zone };
        const by = { threadId: yield* ground.thread, callId: CallId.make("call") };
        const [free, late] = [made("free", zone), made("late", zone)];
        yield* write([made("taken", zone)], { by });
        const refused = [
          yield* Effect.exit(write([free, made("taken", zone)])),
          yield* Effect.exit(write([late], { by })),
        ];
        // The same name in another place is another memory.
        yield* write([made("taken", { _tag: "Zone", zoneId: yield* ground.zone })]);
        expect(refused.map(({ _tag }) => _tag)).toEqual(["Failure", "Failure"]);
        expect(yield* store.read({ ids: [free.memoryId, late.memoryId] })).toEqual([]);
      }),
    );

    it.effect("knows what was taken back, and forgets batches after ninety days", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* MemoryStore, yield* MemoryGround];
        const zone: MemoryScope = { _tag: "Zone", zoneId: yield* ground.zone };
        const first = yield* write([made("one", zone)]);
        const second = yield* write([], { undoes: first });
        yield* store.setUndone(first, true);
        const undone = [yield* store.batch(first), yield* store.batch(second)].map((batch) => batch?.isUndone);
        const undoes = [yield* store.lockBatch(first), yield* store.lockBatch(second)];
        yield* ground.pass(89);
        yield* write([]);
        const early = yield* store.batch(second);
        yield* ground.pass(2);
        yield* write([]);
        expect(undone).toEqual([true, false]);
        expect(undoes).toEqual([null, first]);
        expect(early).toBeDefined();
        expect([yield* store.batch(first), yield* store.batch(second)]).toEqual([undefined, undefined]);
      }),
    );

    it.effect("counts the memories of projects in each zone", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* MemoryStore, yield* MemoryGround];
        const [zoneId, other] = [yield* ground.zone, yield* ground.zone];
        const [one, two] = [yield* ground.project, yield* ground.project];
        yield* write([
          made("one", at(one, zoneId)),
          made("two", at(one, zoneId)),
          made("elsewhere", at(one, other)),
          made("one", at(two, zoneId)),
        ]);
        const all = yield* store.ofProjects([one, two]);
        expect(all).toHaveLength(3);
        expect(all).toContainEqual({ projectId: one, zoneId, count: 2 });
        expect(all).toContainEqual({ projectId: one, zoneId: other, count: 1 });
        expect(all).toContainEqual({ projectId: two, zoneId, count: 1 });
      }),
    );

    it.effect("tells the places that memories are from, each once", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* MemoryStore, yield* MemoryGround];
        const zone: MemoryScope = { _tag: "Zone", zoneId: yield* ground.zone };
        const threadId = yield* ground.thread;
        const from = (position: number): Reference => ({
          threadId,
          position,
          path: "/text",
          start: 0,
          end: 4,
          words: "Ebb",
          who: "person",
          at: 0,
        });
        const origins = [
          { text: "Later", reference: from(7), isQuoted: true },
          { text: "Ebb", reference: from(3), isQuoted: true },
          { text: "Ebb again", reference: from(3), isQuoted: false },
          { text: "By itself", reference: null, isQuoted: false },
        ];
        const step = made("ebb", zone, { origins });
        yield* write([step, made("flood", zone)]);
        const placed = (yield* store.placed).filter((one) => one.threadId === threadId);
        const [kept] = yield* store.read({ ids: [step.memoryId] });
        expect(placed).toEqual([
          { memoryId: step.memoryId, name: "ebb", threadId, position: 3 },
          { memoryId: step.memoryId, name: "ebb", threadId, position: 7 },
        ]);
        expect(kept?.origins).toEqual(origins);
      }),
    );
  });
};

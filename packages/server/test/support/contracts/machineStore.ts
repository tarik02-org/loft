import { CallId } from "@loft/domain/CallId";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import type { StorageId } from "@loft/domain/Storage";
import { ProviderId } from "@loft/domain/Template";
import type { MachineSpec } from "@loft/domain/Template";
import type { ThreadId } from "@loft/domain/Thread";
import { NO_ZONE } from "@loft/domain/Zones";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { StorageStore } from "../../../src/blobs/StorageStore.ts";
import { MachineStore } from "../../../src/environments/MachineStore.ts";
import type { MakingRoom } from "../../../src/environments/MakingRoom.ts";
import type { AddMachine, MachineChange } from "../../../src/environments/MachineStore.ts";
import { storageHere } from "./storedRows.ts";

/** What machines are of, wherever that is kept. */
export class MachineGround extends Context.Service<
  MachineGround,
  {
    readonly environment: (name: string) => Effect.Effect<EnvironmentId>;
    readonly thread: Effect.Effect<{ readonly id: ThreadId; readonly projectId: ProjectId }>;
    /** So long goes by for all machines. */
    readonly passes: (time: Duration.Duration) => Effect.Effect<void>;
    /** By the clock that their times are of. */
    readonly now: Effect.Effect<number>;
  }
>()("@loft/server/test/MachineGround") {}

const HOUR = Duration.hours(1);
const MINUTE_MS = 60_000;
const FOLDERS = ProviderId.make("folders");
export const SPEC: MachineSpec = {
  provider: FOLDERS,
  image: "debian",
  cpus: 1,
  memoryMb: 512,
  setup: "",
  folders: ["~/work"],
  retention: {},
};

/** One that is awake. */
export const machineHere = Effect.fnUntraced(function* (said: Partial<Omit<AddMachine, "id">> = {}, name = "box") {
  const store = yield* MachineStore;
  const id = yield* (yield* MachineGround).environment(`${name}-${crypto.randomUUID()}`);
  yield* store.add({ id, spec: SPEC, projectId: null, kept: true, by: undefined, ...said });
  yield* store.change(id, () => ({ state: "hot", ref: "m-1" }));
  return id;
});
const archiveIn = (storage: StorageId, alsoIn?: StorageId) => ({
  id: "a",
  at: 1_700_000_000_123,
  storage,
  ...(alsoIn === undefined ? {} : { alsoIn }),
  key: "k",
  folders: [],
});

/** What a store of machines promises, wherever it keeps them. */
export const machineStoreContract = <E>(where: Layer.Layer<MachineStore | StorageStore | MachineGround, E>) => {
  layer(where)("a store of machines", (it) => {
    it.effect("keeps another size, and what its template said", () =>
      Effect.gen(function* () {
        const store = yield* MachineStore;
        const id = yield* machineHere();
        expect(yield* store.get(id)).toMatchObject({ spec: SPEC, fromTemplate: SPEC });
        const spec = { ...SPEC, memoryMb: 2048, diskGb: 64 };
        yield* store.change(id, () => ({ spec }));
        expect(yield* store.get(id)).toMatchObject({ spec, fromTemplate: SPEC, renewing: null });
        const renewing = { spec, fromTemplate: spec, wakes: true };
        yield* store.change(id, () => ({ renewing }));
        expect(yield* store.get(id)).toMatchObject({ renewing });
        yield* store.change(id, () => ({ renewing: null }));
        expect(yield* store.get(id)).toMatchObject({ spec, renewing: null });
      }),
    );

    it.effect("has one that is wanted from the moment that it is added, with nothing known of it yet", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* MachineStore, yield* MachineGround];
        const id = yield* ground.environment("new");
        expect(yield* store.get(id)).toBeUndefined();
        yield* store.add({ id, spec: SPEC, projectId: null, kept: false, by: undefined });
        expect(yield* store.get(id)).toMatchObject({
          id,
          name: "new",
          zones: NO_ZONE,
          spec: SPEC,
          ref: null,
          projectId: null,
          kept: false,
          state: "requested",
          wanted: "hot",
          leaving: null,
          keepsPrograms: false,
          heldUntil: null,
          awaySince: null,
          problem: null,
          attempts: 0,
          tryAt: null,
          archive: null,
          checkouts: null,
          archivedEarly: false,
        });
      }),
    );

    it.effect("writes what a rule says of a machine, each thing in its place, and leaves the rest", () =>
      Effect.gen(function* () {
        const store = yield* MachineStore;
        const change = {
          state: "archived",
          wanted: "cold",
          leaving: "stopping",
          ref: null,
          keepsPrograms: true,
          archive: archiveIn(yield* (yield* StorageStore).fresh),
          checkouts: [{ path: "/work/app", hasChanges: true, commits: ["one"] }],
          problem: "It's too busy",
          attempts: 3,
          tryAt: 1_700_000_001_234,
          heldUntil: 1_700_000_002_345,
          kept: false,
          queued: { to: "renewed", may: "anew", at: 1_700_000_003_456, refused: "Its template changed again" },
          askedBy: "5f0c1a52-8d3e-4b7a-9c61-2e4d7f8a9b10",
          archivedEarly: true,
        } as const satisfies MachineChange;
        const id = yield* machineHere();
        const before = yield* store.get(id);
        expect(before).toMatchObject({ state: "hot", wanted: "hot", leaving: null, ref: "m-1", awaySince: null });
        expect(yield* store.change(id, () => change)).toEqual(change);
        const after = yield* store.get(id);
        expect(after).toEqual({ ...before, ...change });
        yield* store.change(id, () => ({ archive: null, checkouts: null, queued: null, tryAt: null, heldUntil: null }));
        const emptied = yield* store.get(id);
        expect(emptied).toEqual({
          ...after,
          archive: null,
          checkouts: null,
          queued: null,
          tryAt: null,
          heldUntil: null,
        });
        expect(yield* store.change(id, () => undefined)).toBeUndefined();
        expect(yield* store.get(id)).toEqual(emptied);
      }),
    );

    it.effect("notes when something came to be so, and when somebody worked there", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* MachineStore, yield* MachineGround];
        const id = yield* machineHere();
        const ages = Effect.gen(function* () {
          const now = yield* ground.now;
          const { since = 0, lastActiveAt = 0 } = (yield* store.get(id)) ?? {};
          return [now - since, now - lastActiveAt].map((age) => (age < 30 * MINUTE_MS ? "new" : "old"));
        });
        yield* ground.passes(HOUR);
        expect(yield* ages).toEqual(["old", "old"]);
        yield* store.change(id, () => ({ lastActiveAt: "now" }));
        expect(yield* ages).toEqual(["old", "new"]);
        yield* ground.passes(HOUR);
        yield* store.change(id, () => ({ since: "now" }));
        expect(yield* ages).toEqual(["new", "old"]);
      }),
    );

    it.effect("asks no rule of one that is deleted, and keeps its name for its project", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* MachineStore, yield* MachineGround];
        const { id: threadId, projectId } = yield* ground.thread;
        const by = { threadId, callId: CallId.make("one") };
        const [id, other] = [yield* machineHere({ projectId, by }), yield* machineHere({ projectId })];
        expect(yield* store.madeBy(by)).toBe(id);
        expect(yield* store.madeBy({ ...by, callId: CallId.make("other") })).toBeUndefined();
        const name = (yield* store.get(id))?.name ?? "";
        expect(yield* store.hadDeleted(projectId, name)).toBe(false);
        yield* store.change(id, () => ({ state: "deleted", wanted: "deleted" }));
        let asked = 0;
        const change = store.change(id, () => {
          asked += 1;
          return { problem: "It is back" };
        });
        expect([yield* change, asked]).toEqual([undefined, 0]);
        expect(yield* store.get(id)).toMatchObject({ state: "deleted", problem: null });
        const seen = Effect.fnUntraced(function* (all: typeof store.all) {
          return (yield* all).map((one) => one.id).filter((one) => one === id || one === other);
        });
        expect([yield* seen(store.all), yield* seen(store.alive)]).toEqual([[id, other], [other]]);
        const elsewhere = (yield* ground.thread).projectId;
        expect([yield* store.hadDeleted(projectId, name), yield* store.hadDeleted(elsewhere, name)]).toEqual([
          true,
          false,
        ]);
      }),
    );

    it.effect("keeps who waits in the order that they were refused, each once, until that is over", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* MachineStore, yield* MachineGround];
        const id = yield* machineHere();
        const [first, second] = [yield* ground.thread, yield* ground.thread];
        const waits = Effect.map(store.waits, (all) =>
          all.filter(({ threadId }) => threadId === first.id || threadId === second.id),
        );
        const forNew = { environmentId: null, provider: FOLDERS, ceiling: null };
        yield* store.wait({ ...forNew, threadId: first.id, projectId: first.projectId });
        yield* ground.passes(Duration.minutes(1));
        yield* store.wait({ ...forNew, threadId: second.id, projectId: second.projectId });
        yield* store.noteTold(first.id);
        expect(yield* waits).toEqual([
          {
            ...forNew,
            threadId: first.id,
            projectId: first.projectId,
            since: expect.any(Number),
            toldAt: expect.any(Number),
          },
          { ...forNew, threadId: second.id, projectId: second.projectId, since: expect.any(Number), toldAt: null },
        ]);
        // Refused once more, it is told again, and does not go to the end of the line.
        yield* store.wait({ ...forNew, threadId: first.id, projectId: null, environmentId: id });
        expect(yield* waits).toMatchObject([
          { threadId: first.id, environmentId: id, projectId: null, toldAt: null },
          { threadId: second.id },
        ]);
        yield* store.endWait(first.id);
        expect(yield* waits).toMatchObject([{ threadId: second.id }]);
      }),
    );

    it.effect("keeps what is done for the room of a provider, each by itself", () =>
      Effect.gen(function* () {
        const { rooms, changeRoom } = yield* MachineStore;
        const [one, other] = [ProviderId.make("room:1"), ProviderId.make("room:2")];
        const room: MakingRoom = {
          _tag: "Stuck",
          provider: one,
          since: 1_700_000_000_123,
          until: null,
          archived: 2,
          bytes: 40 * 1024 ** 3,
          stuck: { why: "failed", detail: "It's full", at: 1_700_000_000_234, again: 1_700_000_001_234 },
          going: null,
          endedAt: 0,
          tried: { free: 14 * 1024 ** 3, taken: 30 * 1024 ** 3, archived: 1, bytes: 20 },
          failed: [yield* machineHere()],
          failures: 1,
          failure: "It's full",
          toldAt: null,
        };
        const own = Effect.map(rooms, (all) => all.filter(({ provider }) => provider === one || provider === other));
        yield* changeRoom(one, (now) => (now === undefined ? room : undefined));
        const active: MakingRoom = {
          ...room,
          _tag: "Archiving",
          provider: other,
          stuck: null,
          going: { id: yield* machineHere(), bytes: 1024 },
        };
        yield* changeRoom(other, () => active);
        expect(yield* own).toEqual([room, active]);
        const ended = { _tag: "Idle", until: 1_700_000_002_345, stuck: null, going: null } as const;
        yield* changeRoom(one, (now) => now && { ...now, ...ended });
        yield* changeRoom(other, () => undefined);
        expect(yield* own).toEqual([{ ...room, ...ended }, active]);
      }),
    );

    it.effect("has time stand still for one whose provider is away, and for no other", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* MachineStore, yield* MachineGround];
        const elsewhere = ProviderId.make("elsewhere");
        const [away, here] = [yield* machineHere({ spec: { ...SPEC, provider: elsewhere } }), yield* machineHere()];
        const minutes = Effect.fnUntraced(function* (id: EnvironmentId) {
          const now = yield* ground.now;
          const { since = 0, lastActiveAt = 0 } = (yield* store.get(id)) ?? {};
          return [since, lastActiveAt].map((at) => Math.round((now - at) / MINUTE_MS));
        });
        yield* ground.passes(HOUR);
        yield* store.notePresent([FOLDERS]);
        const { awaySince } = (yield* store.get(away)) ?? {};
        expect(awaySince).toEqual(expect.any(Number));
        expect(yield* store.get(here)).toMatchObject({ awaySince: null });
        yield* ground.passes(HOUR);
        // Said again, it is away since the first time.
        yield* store.notePresent([FOLDERS]);
        yield* ground.passes(HOUR);
        yield* store.notePresent([FOLDERS, elsewhere]);
        expect(yield* store.get(away)).toMatchObject({ awaySince: null });
        expect([yield* minutes(away), yield* minutes(here)]).toEqual([
          [60, 60],
          [180, 180],
        ]);
      }),
    );

    it.effect("knows which archives are in a storage, and which have copies that are on their way nowhere", () =>
      Effect.gen(function* () {
        const [store, storages] = [yield* MachineStore, yield* StorageStore];
        const [from, to] = [yield* storageHere, yield* storageHere];
        const [whole, strewn] = [yield* machineHere(), yield* machineHere()];
        yield* store.change(whole, () => ({ archive: archiveIn(from) }));
        yield* store.change(strewn, () => ({ archive: archiveIn(from, to) }));
        expect(new Set(yield* store.archivedIn(from))).toEqual(new Set([whole, strewn]));
        expect([yield* store.archivedIn(to), yield* store.archivesStrewn]).toEqual([[], [strewn]]);
        yield* storages.move(from, to);
        expect(yield* store.archivesStrewn).toEqual([]);
        yield* storages.stop(from);
        expect(yield* store.archivesStrewn).toEqual([strewn]);
        yield* store.change(strewn, () => ({ archive: null }));
      }),
    );

    it.effect("gives a machine to one worker at a time, until that lets go or is not heard of any more", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* MachineStore, yield* MachineGround];
        const id = yield* machineHere();
        const [one, other] = [crypto.randomUUID(), crypto.randomUUID()];
        const claims = (worker: string) => store.claim(id, worker, 30);
        expect([yield* claims(one), yield* claims(other), yield* claims(one)]).toEqual([true, false, true]);
        // Whoever does not have it lets nobody else have it.
        yield* store.release(id, other);
        expect(yield* claims(other)).toBe(false);
        yield* store.release(id, one);
        expect(yield* claims(other)).toBe(true);
        yield* ground.passes(Duration.seconds(31));
        expect([yield* claims(one), yield* claims(other)]).toEqual([true, false]);
      }),
    );
  });
};

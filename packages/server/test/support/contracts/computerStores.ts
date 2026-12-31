import type { EnvironmentId } from "@loft/domain/Environment";
import type { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { ComputerStore } from "../../../src/environments/ComputerStore.ts";
import type { ComputerRecord } from "../../../src/environments/ComputerStore.ts";
import { TicketStore } from "../../../src/environments/TicketStore.ts";
import type { TicketAt } from "../../../src/environments/TicketStore.ts";

/** What computers and tickets are of, wherever that is kept. */
export class ComputerGround extends Context.Service<
  ComputerGround,
  {
    readonly environment: Effect.Effect<EnvironmentId>;
    readonly remove: (id: EnvironmentId) => Effect.Effect<void>;
    /** One that is open. */
    readonly thread: Effect.Effect<ThreadId>;
    readonly close: (id: ThreadId) => Effect.Effect<void>;
    readonly drop: (id: ThreadId) => Effect.Effect<void>;
  }
>()("@loft/server/test/ComputerGround") {}

const newKey = () => crypto.randomUUID();
const added = Effect.fnUntraced(function* (key = newKey()) {
  const environmentId = yield* (yield* ComputerGround).environment;
  yield* (yield* ComputerStore).add({ key, environmentId, system: "macos", arch: "aarch64" });
  return { key, environmentId };
});
const NEW: Partial<ComputerRecord> = {
  system: "macos",
  arch: "aarch64",
  paused: null,
  trouble: null,
  rules: null,
  tickets: [],
  hasLeft: false,
};

/** Those of one computer. */
const pathsOf = (id: EnvironmentId, all: ReadonlyArray<TicketAt>) =>
  all.flatMap(({ environmentId, path }) => (environmentId === id ? [path] : [])).toSorted();

/** What the stores of computers promise, wherever they keep them. */
export const computerStoresContract = <E>(where: Layer.Layer<ComputerStore | TicketStore | ComputerGround, E>) => {
  layer(where)("a store of computers", (it) => {
    it.effect("finds one by its key and by its environment, and as often as it says something, what it said last", () =>
      Effect.gen(function* () {
        const { byKey, get, say } = yield* ComputerStore;
        const [{ key, environmentId }, beside] = [yield* added(), yield* added()];
        expect(yield* byKey(key)).toMatchObject({ ...NEW, key, environmentId });
        const rules = {
          folders: [{ path: "/home/kim", access: "write" }],
          network: "list",
          sites: ["*.a.com"],
        } as const;
        const tickets = [{ path: "/home/kim/film.mov", waits: true }];
        yield* say(key, { paused: "here", trouble: "No bubblewrap", rules, tickets });
        expect(yield* get(environmentId)).toMatchObject({ paused: "here", trouble: "No bubblewrap", rules, tickets });
        yield* say(key, { paused: null, trouble: null, rules, tickets: [] });
        expect(yield* get(environmentId)).toMatchObject({ paused: null, trouble: null, rules, tickets: [] });
        expect(yield* get(beside.environmentId)).toMatchObject(NEW);
        expect(yield* byKey(newKey())).toBeUndefined();
      }),
    );

    it.effect("knows one still whose environment was removed here, and tells it from one that has left", () =>
      Effect.gen(function* () {
        const [store, { remove }] = [yield* ComputerStore, yield* ComputerGround];
        const [removed, left, there] = [yield* added(), yield* added(), yield* added()];
        yield* remove(removed.environmentId);
        yield* store.leave(left.key);
        expect(yield* store.byKey(removed.key)).toMatchObject({ environmentId: null, hasLeft: false });
        expect(yield* store.byKey(left.key)).toMatchObject({ environmentId: left.environmentId, hasLeft: true });
        const ids = [removed, left, there].map(({ environmentId }) => environmentId);
        expect(yield* store.still(ids)).toEqual(new Set([left.environmentId, there.environmentId]));
        const keys = (all: ReadonlyArray<ComputerRecord>) =>
          [removed, left, there].map(({ key }) => all.some((one) => one.key === key));
        expect([keys(yield* store.present), keys(yield* store.all)]).toEqual([
          [false, true, true],
          [true, true, true],
        ]);
      }),
    );

    it.effect("has one known by its next key alone, also where that was done before, and by no other's", () =>
      Effect.gen(function* () {
        const { byKey, renew } = yield* ComputerStore;
        const [{ key, environmentId }, other, next] = [yield* added(), yield* added(), newKey()];
        expect([yield* renew(key, next), yield* renew(key, next)]).toEqual([true, true]);
        expect(yield* byKey(key)).toBeUndefined();
        expect(yield* byKey(next)).toMatchObject({ key: next, environmentId });
        yield* renew(next, other.key);
        expect((yield* byKey(next))?.environmentId).toBe(environmentId);
        expect((yield* byKey(other.key))?.environmentId).toBe(other.environmentId);
        const nobody = newKey();
        expect(yield* renew(newKey(), nobody)).toBe(false);
        expect(yield* byKey(nobody)).toBeUndefined();
      }),
    );

    it.effect("keeps what somebody wants of its program until it runs another one, or says why it does not", () =>
      Effect.gen(function* () {
        const { get, runs, askUpdate, notUpdated } = yield* ComputerStore;
        const { key, environmentId } = yield* added();
        const old = { version: "0.2.0", updates: true, notUpdated: undefined };
        const now = get(environmentId);
        yield* runs(key, old);
        expect(yield* now).toMatchObject({ version: "0.2.0", updates: true, updateAskedAt: null, updateProblem: null });
        yield* askUpdate(environmentId);
        // It was away, or its connection broke.
        yield* runs(key, old);
        expect(yield* now).toMatchObject({ updateAskedAt: expect.any(Number), updateProblem: null });
        yield* notUpdated(key, "Not signed");
        expect(yield* now).toMatchObject({ updateAskedAt: null, updateProblem: "Not signed" });
        yield* runs(key, old);
        expect(yield* now).toMatchObject({ updateProblem: "Not signed" });
        yield* askUpdate(environmentId);
        expect(yield* now).toMatchObject({ updateAskedAt: expect.any(Number), updateProblem: null });
        yield* runs(key, { ...old, notUpdated: "It didn't start" });
        expect(yield* now).toMatchObject({ updateAskedAt: null, updateProblem: "It didn't start" });
        yield* askUpdate(environmentId);
        yield* runs(key, { ...old, version: "0.3.0" });
        expect(yield* now).toMatchObject({ version: "0.3.0", updateAskedAt: null, updateProblem: null });
      }),
    );

    it.effect("takes no second one of a key or an environment", () =>
      Effect.gen(function* () {
        const [{ add, byKey }, ground] = [yield* ComputerStore, yield* ComputerGround];
        const { key, environmentId } = yield* added();
        const another = yield* ground.environment;
        yield* Effect.flip(add({ key, environmentId: another, system: "linux", arch: "x86_64" }));
        yield* Effect.flip(add({ key: newKey(), environmentId, system: "linux", arch: "x86_64" }));
        expect(yield* byKey(key)).toMatchObject({ environmentId, system: "macos" });
      }),
    );
  });

  layer(where)("a store of what was dropped from computers", (it) => {
    it.effect("says once what threads have, and what no open one has any more", () =>
      Effect.gen(function* () {
        const [{ use, used, over, forget }, ground] = [yield* TicketStore, yield* ComputerGround];
        const environmentId = yield* ground.environment;
        const [one, other, gone] = [yield* ground.thread, yield* ground.thread, yield* ground.thread];
        const at = (path: string) => ({ environmentId, path });
        const [film, notes, song] = [at("/film"), at("/notes"), at("/song")];
        yield* use(film, one);
        yield* use(film, one);
        yield* use(film, other);
        yield* use(notes, one);
        yield* use(song, gone);
        const isOver = Effect.map(over, (all) => pathsOf(environmentId, all));
        expect(pathsOf(environmentId, yield* used)).toEqual(["/film", "/notes", "/song"]);
        expect(yield* isOver).toEqual([]);
        yield* ground.close(one);
        yield* ground.drop(gone);
        expect(yield* isOver).toEqual(["/notes", "/song"]);
        yield* ground.close(other);
        expect(yield* isOver).toEqual(["/film", "/notes", "/song"]);
        yield* forget(film);
        expect(pathsOf(environmentId, yield* used)).toEqual(["/notes", "/song"]);
      }),
    );

    it.effect("gives a fork what the other thread has", () =>
      Effect.gen(function* () {
        const [{ use, copy, over }, ground] = [yield* TicketStore, yield* ComputerGround];
        const environmentId = yield* ground.environment;
        const [thread, fork, beside] = [yield* ground.thread, yield* ground.thread, yield* ground.thread];
        yield* use({ environmentId, path: "/film" }, thread);
        yield* use({ environmentId, path: "/notes" }, beside);
        yield* copy(thread, fork);
        yield* ground.close(thread);
        yield* ground.close(beside);
        expect(pathsOf(environmentId, yield* over)).toEqual(["/notes"]);
      }),
    );
  });
};

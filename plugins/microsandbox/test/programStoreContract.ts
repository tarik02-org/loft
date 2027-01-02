import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { ProgramStore } from "../src/server/ProgramStore.ts";
import type { Said } from "../src/server/ProgramStore.ts";

const newKey = () => crypto.randomUUID();
const UNLIMITED = {
  mostCpus: null,
  mostMemoryMb: null,
  mostDiskGb: null,
  togetherAwake: null,
  togetherCpus: null,
  togetherMemoryMb: null,
  togetherDiskGb: null,
  keepsRoom: true,
  roomBelowGb: null,
  roomUntilGb: null,
};
const memoryMb = null;
const seenAt: unknown = expect.any(Number);
const saying = (more: Partial<Said> = {}): Said => ({ name: "kvm", version: "1.0.0", problem: null, ...more });

/** What `ProgramStore` promises, whatever is behind it. */
export const programStoreContract = <E>(store: Layer.Layer<ProgramStore, E>) => {
  layer(store)("programs that are let in", (it) => {
    it.effect("gives them back in the order that they came, until they are removed", () =>
      Effect.gen(function* () {
        const { all, add, has, remove } = yield* ProgramStore;
        const first = yield* add(newKey(), saying({ name: "first", problem: "No KVM" }));
        const second = yield* add(newKey(), saying({ name: "second" }));
        const own = Effect.map(all, (found) => found.filter(({ id }) => id === first.id || id === second.id));
        const said = { name: "first", version: "1.0.0", problem: "No KVM" };
        expect(first).toEqual({ id: first.id, ...said, ...UNLIMITED, memoryMb, seenAt });
        expect(yield* own).toEqual([first, second]);
        yield* remove(first.id);
        expect(yield* own).toEqual([second]);
        expect([yield* has(first.id), yield* has(second.id), yield* has("not an ID")]).toEqual([false, true, false]);
      }),
    );

    it.effect("knows one by its key, with what it says now, and nobody else", () =>
      Effect.gen(function* () {
        const { all, add, called } = yield* ProgramStore;
        const [key, stranger] = [newKey(), newKey()];
        const { id } = yield* add(key, saying({ problem: "No KVM" }));
        const beside = yield* add(newKey(), saying({ name: "beside" }));
        const now = saying({ name: "attic", version: "1.1.0" });
        expect(yield* called(key, now)).toEqual({ id, ...now, ...UNLIMITED, memoryMb, seenAt });
        const before = yield* all;
        expect(before).toEqual(expect.arrayContaining([{ id, ...now, ...UNLIMITED, memoryMb, seenAt }, beside]));
        expect(yield* called(stranger, now)).toBeUndefined();
        expect(yield* all).toEqual(before);
      }),
    );

    it.effect("keeps the limits that a person has set, whatever a program says", () =>
      Effect.gen(function* () {
        const { add, called, limit, measured } = yield* ProgramStore;
        const key = newKey();
        const { id } = yield* add(key, saying());
        const most = {
          ...UNLIMITED,
          mostCpus: 4,
          mostDiskGb: 64,
          togetherAwake: 12,
          togetherCpus: 8,
          togetherMemoryMb: 16_384,
        };
        const room = { keepsRoom: false, roomBelowGb: 100, roomUntilGb: 150 };
        expect(yield* limit(id, most)).toEqual({ id, ...saying(), ...most, memoryMb, seenAt });
        expect(yield* called(key, saying({ name: "attic" }))).toMatchObject({ name: "attic", ...most });
        expect(yield* limit(id, { ...UNLIMITED, ...room })).toMatchObject(room);
        yield* measured(id, 131_072);
        expect(yield* limit(id, UNLIMITED)).toMatchObject({ ...UNLIMITED, memoryMb: 131_072 });
        expect(yield* limit(crypto.randomUUID(), most)).toBeUndefined();
      }),
    );

    it.effect("takes another key in the place of one, also where that was done before, and only of one it knows", () =>
      Effect.gen(function* () {
        const { add, called, renew } = yield* ProgramStore;
        const [former, next, stranger, unknown] = [newKey(), newKey(), newKey(), newKey()];
        const { id } = yield* add(former, saying());
        expect(yield* renew(former, next)).toBe(true);
        expect(yield* called(former, saying())).toBeUndefined();
        expect((yield* called(next, saying()))?.id).toBe(id);
        expect(yield* renew(former, next)).toBe(true);
        expect(yield* renew(stranger, unknown)).toBe(false);
        expect(yield* called(unknown, saying())).toBeUndefined();
      }),
    );

    it.effect("never gives one the key of another", () =>
      Effect.gen(function* () {
        const { add, called, renew } = yield* ProgramStore;
        const [one, other] = [newKey(), newKey()];
        const [{ id: ofOne }, { id: ofOther }] = [yield* add(one, saying()), yield* add(other, saying())];
        yield* renew(one, other);
        const ids = [(yield* called(one, saying()))?.id, (yield* called(other, saying()))?.id];
        expect(ids).toEqual([ofOne, ofOther]);
      }),
    );
  });
};

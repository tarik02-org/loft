import { expect, layer } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as TestClock from "effect/testing/TestClock";

import { makeKeeping } from "#/connection/keeping.ts";

const tides = { kind: "threads", key: "tides" };
const harbour = { kind: "threads", key: "harbour" };
const text = (length: number) => "a".repeat(length);
const later = TestClock.adjust(Duration.minutes(1));

/** What a device keeps, whatever store of keys and values there is. */
export const keepingContract = <E>(where: Layer.Layer<KeyValueStore.KeyValueStore, E>) => {
  layer(where)("what a device keeps", (it) => {
    /** With nothing in it, and room for so much. */
    const begin = Effect.fnUntraced(function* (most?: number) {
      const store = yield* KeyValueStore.KeyValueStore;
      yield* store.clear;
      return { store, ...makeKeeping(store, most) };
    });

    it.effect("has the parts of each thing as they were written last, and nothing of another", () =>
      Effect.gen(function* () {
        const { read, write } = yield* begin();
        // Names that would run into each other if they were only put together.
        const others = [
          { kind: "threads", key: "tides/1" },
          { kind: "threads/tides", key: "" },
          { kind: "thread", key: "stides" },
        ];
        yield* write(
          tides,
          new Map([
            ["1", "low"],
            ["2", "high"],
            ["a/b", "“ü”\u0000"],
          ]),
        );
        yield* Effect.forEach(others, (one) => write(one, new Map([["1", one.key]])));
        yield* write(
          tides,
          new Map([
            ["1", "lower"],
            ["2", undefined],
          ]),
        );
        expect(yield* read(tides)).toEqual(
          new Map([
            ["1", "lower"],
            ["a/b", "“ü”\u0000"],
          ]),
        );
        expect(yield* read(tides, ["1", "2"])).toEqual(new Map([["1", "lower"]]));
        expect(yield* Effect.forEach(others, (one) => read(one))).toEqual(
          others.map(({ key }) => new Map([["1", key]])),
        );
        expect(yield* read(harbour)).toEqual(new Map());
      }),
    );

    it.effect("takes one away with all of its parts, and leaves nothing of it", () =>
      Effect.gen(function* () {
        const { store, read, write, drop } = yield* begin();
        yield* write(
          tides,
          new Map([
            ["1", "low"],
            ["2", "high"],
          ]),
        );
        yield* drop(tides);
        expect(yield* store.keys).toEqual([]);
        yield* write(harbour, new Map([["1", "in"]]));
        yield* drop(tides);
        expect(yield* read(harbour)).toEqual(new Map([["1", "in"]]));
      }),
    );

    it.effect("makes room with what was used longest ago", () =>
      Effect.gen(function* () {
        const { read, write, use, trim } = yield* begin(25);
        const names = ["one", "two", "three"].map((key) => ({ kind: "threads", key }));
        yield* Effect.forEach(names, (one) =>
          Effect.andThen(
            write(
              one,
              new Map([
                ["1", text(5)],
                ["2", text(5)],
              ]),
            ),
            later,
          ),
        );
        const [first] = names;
        if (first !== undefined) {
          yield* use(first);
        }
        yield* trim;
        const left = yield* Effect.forEach(names, (one) => Effect.map(read(one), ({ size }) => size));
        expect(left).toEqual([2, 0, 2]);
        // Nothing more goes while there is room.
        yield* trim;
        expect(yield* Effect.forEach(names, (one) => Effect.map(read(one), ({ size }) => size))).toEqual(left);
      }),
    );

    it.effect("takes away what a write has left that broke off, and what cannot be read", () =>
      Effect.gen(function* () {
        const { store, read, write, trim } = yield* begin();
        yield* write(tides, new Map([["1", "low"]]));
        const whole = yield* store.keys;
        // As a page that was closed before all of it was written.
        yield* write(harbour, new Map([["1", "in"]]));
        for (const key of (yield* store.keys).filter((one) => one.startsWith("about/") && !whole.includes(one))) {
          yield* store.remove(key);
        }
        yield* store.set("about/threads/lost/", "no JSON");
        yield* makeKeeping(store).trim;
        yield* trim;
        expect((yield* store.keys).toSorted()).toEqual(whole.toSorted());
        expect(yield* read(tides)).toEqual(new Map([["1", "low"]]));
      }),
    );

    it.effect("has nothing once somebody has signed out", () =>
      Effect.gen(function* () {
        const { store, write, clear } = yield* begin();
        yield* write(tides, new Map([["1", "low"]]));
        // One that is still on its way as they do is written before that, or not at all.
        yield* Effect.all([write(harbour, new Map([["1", "in"]])), write(tides, new Map([["1", "high"]])), clear], {
          concurrency: "unbounded",
        });
        expect(yield* store.keys).toEqual([]);
        // What was known of it before is gone too.
        yield* write(tides, new Map([["2", "high"]]));
        expect((yield* store.keys).length).toBe(2);
        expect(yield* makeKeeping(store).read(tides)).toEqual(new Map([["2", "high"]]));
      }),
    );
  });
};

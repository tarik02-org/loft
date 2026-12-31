import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { KnowledgeStore } from "../src/server/KnowledgeStore.ts";

const LONG_AGO = "1960-01-01T00:00:00.000Z";
const LATER = "2100-01-01T00:00:00.000Z";

/** What a store of what was read promises, wherever it keeps that. */
export const knowledgeStoreContract = <E>(where: Layer.Layer<KnowledgeStore, E>) => {
  layer(where)("what was read of models.dev", (it) => {
    it.effect("is due until somebody asks, and was read once they say so", () =>
      Effect.gen(function* () {
        const { begin, end, refreshing } = yield* KnowledgeStore;
        const first = yield* refreshing;
        yield* begin;
        const begun = yield* refreshing;
        yield* end("it is away");
        const failed = yield* refreshing;
        yield* end(null);
        const read = yield* refreshing;
        yield* end("it is away again");
        const later = yield* refreshing;
        expect(first).toEqual({ isOn: true, isDue: true, refreshedAt: null, problem: null });
        expect(begun).toEqual({ ...first, isDue: false });
        expect(failed).toEqual({ ...begun, problem: "it is away" });
        expect(read).toEqual({ isOn: true, isDue: false, refreshedAt: expect.any(Date), problem: null });
        expect(later).toEqual({ ...read, problem: "it is away again" });
      }),
    );

    it.effect("is off as long as somebody says so", () =>
      Effect.gen(function* () {
        const { refreshing, turn } = yield* KnowledgeStore;
        yield* turn(false);
        const off = yield* refreshing;
        yield* turn(true);
        expect([off?.isOn, (yield* refreshing)?.isOn]).toEqual([false, true]);
      }),
    );

    it.effect("has the last version of each document, and says anew when it was read", () =>
      Effect.gen(function* () {
        const { document, keep, readSince } = yield* KnowledgeStore;
        const when = Effect.map(readSince(LONG_AGO), (all) => new Map(all.map(({ name, at }) => [name, at])));
        yield* keep("a", "1", '{"id":"a","models":[1,2]}');
        yield* keep("b", "1", "[]");
        const before = yield* when;
        yield* keep("a", "2", '{"id":"a","models":[]}');
        const after = yield* when;
        expect(yield* document("a")).toEqual({ version: "2", data: { id: "a", models: [] } });
        expect(yield* document("none")).toBeUndefined();
        expect([...after.keys()].toSorted()).toEqual(["a", "b"]);
        expect(after.get("a")).not.toBe(before.get("a"));
        expect(after.get("b")).toBe(before.get("b"));
        expect(yield* readSince(LATER)).toEqual([]);
      }),
    );

    it.effect("takes no text with a zero, and keeps what there was", () =>
      Effect.gen(function* () {
        const { document, keep } = yield* KnowledgeStore;
        yield* keep("c", "1", '"fine"');
        const refused = yield* Effect.exit(keep("c", "2", '"no\\u0000"'));
        expect(refused._tag).toBe("Failure");
        expect(yield* document("c")).toEqual({ version: "1", data: "fine" });
      }),
    );
  });
};

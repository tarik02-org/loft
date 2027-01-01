import { DraftId, DraftKind } from "@loft/domain/Draft";
import { PluginId } from "@loft/domain/Plugin";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import type { DraftQueries } from "../../../src/drafts/DraftsLive.ts";

/** What moves the clock by which drafts are old. */
export class DraftGround extends Context.Service<
  DraftGround,
  { readonly daysLater: (days: number) => Effect.Effect<void> }
>()("@loft/server/test/DraftGround") {}

const THREAD = DraftKind.make("thread");
const MONTH = Duration.days(30);
export const newDraft = () => DraftId.make(crypto.randomUUID());
const draftOf = (value: string, kind = THREAD) => ({ id: newDraft(), kind, value, others: null });

/** What a store of drafts promises, wherever it keeps them. */
export const draftStoreContract = <E, R>(
  where: Layer.Layer<DraftGround | R, E>,
  drafts: Effect.Effect<DraftQueries, never, R>,
) => {
  layer(where)("a store of drafts", (it) => {
    /** Those of these that are there. */
    const some = Effect.fnUntraced(function* (store: DraftQueries, ...of: ReadonlyArray<{ readonly id: DraftId }>) {
      const all = yield* store.all;
      return of.flatMap(({ id }) => all.filter((one) => one.id === id));
    });

    it.effect("has each as it was written last, with any text that people can paste, however long that is ago", () =>
      Effect.gen(function* () {
        const store = yield* drafts;
        const [one, other] = [draftOf('"a"'), draftOf(JSON.stringify("\u0000 \ud800"))];
        yield* store.put(one);
        yield* store.put(other);
        const next = { ...one, value: '"b"', others: '["a"]' };
        yield* store.put(next);
        yield* (yield* DraftGround).daysLater(400);
        yield* store.forgetRemoved(MONTH);
        expect(yield* some(store, one, other)).toEqual([next, other]);
        expect(yield* store.locked([other.id, newDraft()])).toEqual([other]);
      }),
    );

    it.effect("has a removed one for a while, only to be written again", () =>
      Effect.gen(function* () {
        const store = yield* drafts;
        const [ground, one] = [yield* DraftGround, { ...draftOf('"a"'), others: '["b"]' }];
        yield* store.put(one);
        yield* store.remove(one.id);
        const removed = { all: yield* some(store, one), locked: yield* store.locked([one.id]) };
        yield* ground.daysLater(29);
        // It is as old as when it was removed first.
        yield* store.remove(one.id);
        yield* store.forgetRemoved(MONTH);
        const kept = yield* store.locked([one.id]);
        yield* ground.daysLater(2);
        yield* store.forgetRemoved(MONTH);
        const gone = yield* store.locked([one.id]);
        yield* store.put(one);
        expect(removed).toEqual({ all: [], locked: [{ ...one, value: null, others: null }] });
        expect([kept.length, gone]).toEqual([1, []]);
        expect(yield* some(store, one)).toEqual([one]);
      }),
    );

    it.effect("keeps one that was written again after it was removed", () =>
      Effect.gen(function* () {
        const store = yield* drafts;
        const one = draftOf('"a"');
        yield* store.put(one);
        yield* store.remove(one.id);
        yield* store.put(one);
        yield* (yield* DraftGround).daysLater(400);
        yield* store.forgetRemoved(MONTH);
        expect(yield* some(store, one)).toEqual([one]);
      }),
    );

    it.effect("forgets those of a plugin, and of none that is called like it", () =>
      Effect.gen(function* () {
        const store = yield* drafts;
        const all = ["tides/entry", "tides-again/entry", "thread"].map((kind) => draftOf("1", DraftKind.make(kind)));
        yield* Effect.forEach(all, store.put);
        yield* store.forgetPlugin(PluginId.make("tides"));
        expect(yield* some(store, ...all)).toEqual(all.slice(1));
      }),
    );
  });
};

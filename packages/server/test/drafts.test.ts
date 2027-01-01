import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { DraftKind } from "@loft/domain/Draft";
import type { DraftId } from "@loft/domain/Draft";
import { waitFor } from "@loft/domain/testing/waiting";
import { markOf } from "@loft/domain/View";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { Drafts } from "../src/drafts/Drafts.ts";
import { makeDrafts } from "../src/drafts/DraftsLive.ts";
import { makeDraftStoreTest } from "../src/drafts/DraftStoreTest.ts";
import { newDraft } from "./support/contracts/draftStore.ts";

const THREAD = DraftKind.make("thread");
const Here = Layer.effect(
  Drafts,
  Effect.suspend(() => makeDrafts(makeDraftStoreTest())),
).pipe(Layer.provide(WithoutDatabase));
const at = (id: DraftId, value: string | null) => ({ id, kind: THREAD, isOthers: false, value });

const save = Effect.fnUntraced(function* (
  id: DraftId,
  value: string | null,
  { known = [], page = "one" }: { known?: ReadonlyArray<string | null>; page?: string } = {},
) {
  const { otherwise } = yield* (yield* Drafts).save(page, [{ ...at(id, value), known: known.map(markOf) }]);
  return otherwise;
});
const now = Effect.gen(function* () {
  const [first] = yield* (yield* Drafts).watch("another").pipe(Stream.take(1), Stream.runCollect);
  return first?.values ?? [];
});

it.effect("has each by itself until it is sent, and says nothing to who knows what there is", () =>
  Effect.gen(function* () {
    const [one, other] = [newDraft(), newDraft()];
    const said = [yield* save(one, '"a"', { known: [null] }), yield* save(other, '"b"', { known: [null] })];
    const both = yield* now;
    said.push(yield* save(other, null, { known: ['"b"'] }));
    expect(both).toEqual([at(one, '"a"'), at(other, '"b"')]);
    expect(yield* now).toEqual([at(one, '"a"')]);
    expect(said).toEqual([[], [], []]);
  }).pipe(Effect.provide(Here)),
);

it.effect("keeps both where two pages wrote without knowing of each other, and tells the page so", () =>
  Effect.gen(function* () {
    const id = newDraft();
    yield* save(id, '"theirs"', { known: [null], page: "two" });
    const others = { id, kind: THREAD, isOthers: true, value: '["theirs"]' };
    expect(yield* save(id, '"mine"', { known: [null] })).toEqual([others]);
    expect(yield* now).toEqual([at(id, '"mine"'), others]);
  }).pipe(Effect.provide(Here)),
);

it.effect("takes what one page sends in its order: the later one wins", () =>
  Effect.gen(function* () {
    const id = newDraft();
    const typed = ['"a"', '"ab"', '"abc"'];
    yield* Effect.forEach(typed, (value, index) => save(id, value, { known: [null, ...typed.slice(0, index)] }), {
      concurrency: "unbounded",
    });
    expect(yield* now).toEqual([at(id, '"abc"')]);
  }).pipe(Effect.provide(Here)),
);

it.effect("tells other pages, and not the one that wrote", () =>
  Effect.gen(function* () {
    const id = newDraft();
    const listening = yield* Latch.make();
    const heard = yield* (yield* Drafts).watch("two").pipe(
      Stream.tap(({ isAll }) => (isAll ? listening.open : Effect.void)),
      Stream.filter(({ isAll }) => !isAll),
      Stream.take(1),
      Stream.runCollect,
      Effect.forkScoped,
    );
    yield* listening.await;
    yield* save(id, '"by themselves"', { known: [null], page: "two" });
    yield* save(id, '"a"', { known: ['"by themselves"'] });
    const news = { isAll: false, at: expect.any(Number), values: [at(id, '"a"')] };
    expect(yield* Fiber.join(heard).pipe(waitFor("the news of the other page"))).toEqual([news]);
  }).pipe(Effect.provide(Here)),
);

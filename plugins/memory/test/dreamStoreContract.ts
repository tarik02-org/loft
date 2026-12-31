import { ModelId } from "@loft/domain/Model";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { scopeKey } from "../src/Memory.ts";
import type { MemoryScope } from "../src/Memory.ts";
import { DreamStore } from "../src/server/DreamStore.ts";

/** What dreams are in: threads and their projects. */
export class DreamGround extends Context.Service<
  DreamGround,
  { readonly thread: Effect.Effect<ThreadId>; readonly project: Effect.Effect<ProjectId> }
>()("@loft/plugin-memory/test/DreamGround") {}

/** A place that no other test has. */
export const somewhere = (): MemoryScope => ({ _tag: "Zone", zoneId: ZoneId.make(crypto.randomUUID()) });
export const dreamAt = Effect.fnUntraced(function* (scope: MemoryScope) {
  return (yield* (yield* DreamStore).all).find(({ place }) => place === scopeKey(scope));
});

/** What a store of dreams promises, wherever it keeps them. */
export const dreamStoreContract = <E>(where: Layer.Layer<DreamStore | DreamGround, E>) => {
  layer(where)("a store of dreams", (it) => {
    it.effect("has one for each place, from the wish for it to its end", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* DreamStore, yield* DreamGround];
        const [scope, other] = [somewhere(), somewhere()];
        const place = scopeKey(scope);
        const work = { model: ModelId.make("demo/echo"), effort: null };
        const begun = { threadId: yield* ground.thread, projectId: yield* ground.project };
        const nothing = yield* dreamAt(scope);
        yield* store.want([scope, other], work);
        const wanted = yield* dreamAt(scope);
        yield* store.begin(place, begun);
        const working = yield* dreamAt(scope);
        yield* store.end(place);
        const done = yield* dreamAt(scope);
        yield* store.fail(place, "Turned off");
        const failed = yield* dreamAt(scope);
        yield* store.want([scope], null);
        expect(nothing).toBeUndefined();
        expect(wanted).toEqual({
          place,
          scope,
          state: "Waiting",
          work,
          threadId: null,
          projectId: null,
          beganAt: null,
          problem: null,
        });
        // What was chosen was for that one alone.
        expect(working).toEqual({ ...wanted, ...begun, state: "Working", work: null, beganAt: expect.any(Number) });
        expect(done).toEqual({ ...working, state: "Done" });
        expect(failed).toEqual({ ...working, state: "Failed", problem: "Turned off" });
        expect(yield* dreamAt(scope)).toEqual({ ...working, state: "Waiting" });
        expect(yield* dreamAt(other)).toMatchObject({ state: "Waiting", work });
      }),
    );

    it.effect("knows what a person has begun, by the request, and that no other one is due there", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* DreamStore, yield* DreamGround];
        const [one, two] = [somewhere(), somewhere()];
        const [threadId, newId] = [yield* ground.thread, crypto.randomUUID()];
        yield* store.want([one], null);
        yield* store.noteBegun([one, two], { threadId, newId });
        const dreams = [yield* dreamAt(one), yield* dreamAt(two)];
        expect(dreams).toEqual(
          [one, two].map((scope) =>
            expect.objectContaining({ scope, state: "Done", threadId, projectId: null, beganAt: expect.any(Number) }),
          ),
        );
        expect(yield* store.begunBy(newId)).toBe(threadId);
        expect(yield* store.begunBy(crypto.randomUUID())).toBeUndefined();
      }),
    );

    it.effect("keeps when it goes over all places by itself, and when it did last", () =>
      Effect.gen(function* () {
        const store = yield* DreamStore;
        const plan = { every: "week", timeZone: "Asia/Tokyo" } as const;
        yield* store.setPlan(plan, 5000);
        yield* store.noteLast;
        const planned = yield* store.plan;
        yield* store.setPlan(null, null);
        expect(planned).toEqual({ plan, nextAt: 5000, lastAt: expect.any(Number) });
        expect(yield* store.lockPlan).toEqual({ ...planned, plan: null, nextAt: null });
      }),
    );
  });
};

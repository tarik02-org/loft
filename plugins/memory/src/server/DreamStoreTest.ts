import type { ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { scopeKey } from "../Memory.ts";
import type { MemoryScope } from "../Memory.ts";
import { DreamStore } from "./DreamStore.ts";
import type { PlaceDream, StoredPlan } from "./DreamStore.ts";

/** `DreamStore` in memory. Of a transaction that fails, what it was given stays. */
export const DreamStoreTest = Layer.sync(DreamStore, () => {
  let dreams: ReadonlyMap<string, PlaceDream> = new Map();
  let plan: StoredPlan = { plan: null, nextAt: null, lastAt: null };
  /** The threads that requests have begun. */
  const begun = new Map<string, ThreadId>();

  const change = (place: string, more: Partial<PlaceDream>) =>
    Effect.sync(() => {
      const one = dreams.get(place);
      dreams = one === undefined ? dreams : new Map(dreams).set(place, { ...one, ...more });
    });
  const put = (scope: MemoryScope, more: Pick<PlaceDream, "state"> & Partial<PlaceDream>) =>
    Effect.sync(() => {
      const place = scopeKey(scope);
      const before = dreams.get(place) ?? { work: null, threadId: null, projectId: null, beganAt: null };
      dreams = new Map(dreams).set(place, { ...before, place, scope, ...more, problem: null });
    });

  return DreamStore.of({
    all: Effect.sync(() => [...dreams.values()].toSorted((one, other) => (one.place < other.place ? -1 : 1))),
    plan: Effect.sync(() => plan),
    lockPlan: Effect.sync(() => plan),
    setPlan: (next, nextAt) =>
      Effect.sync(() => {
        plan = { ...plan, plan: next, nextAt };
      }),
    noteLast: Effect.map(Clock.currentTimeMillis, (lastAt) => {
      plan = { ...plan, lastAt };
    }),
    want: (scopes, work) =>
      Effect.forEach(scopes, (scope) => put(scope, { state: "Waiting", work }), { discard: true }),
    begin: (place, { threadId, projectId }) =>
      Effect.flatMap(Clock.currentTimeMillis, (beganAt) =>
        change(place, { state: "Working", threadId, projectId, beganAt, work: null }),
      ),
    end: (place) => change(place, { state: "Done" }),
    fail: (place, problem) => change(place, { state: "Failed", problem }),
    noteBegun: Effect.fnUntraced(function* (scopes, { threadId, newId }) {
      const beganAt = yield* Clock.currentTimeMillis;
      yield* Effect.forEach(scopes, (scope) => put(scope, { state: "Done", threadId, beganAt }), { discard: true });
      if (newId !== undefined && scopes.length > 0) {
        begun.set(newId, threadId);
      }
    }),
    begunBy: (newId) => Effect.sync(() => begun.get(newId)),
  });
});

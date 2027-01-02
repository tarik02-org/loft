import { BranchId, ThreadId } from "@loft/domain/Thread";
import type { Turn } from "@loft/domain/Thread";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";

import { runIn } from "#/connection/place.ts";
import { itemAt, says, turnOf, userAt } from "#/testing/turns.ts";
import { placeOf } from "#/testing/place.ts";
import { keptThread } from "#/thread/keptThread.ts";
import { advance, cursorOf, EMPTY, gapAt, withWindow } from "#/thread/threadView.ts";
import type { ThreadView } from "#/thread/threadView.ts";

const [main, other] = [BranchId.make("main"), BranchId.make("other")];

const store = Effect.runSync(
  Effect.scoped(
    Effect.map(Layer.build(KeyValueStore.layerMemory), (made) => Context.get(made, KeyValueStore.KeyValueStore)),
  ),
);
runIn(placeOf({ kept: Layer.succeed(KeyValueStore.KeyValueStore, store) }));

/** From one position to another, with an answer to what the person says at the first one. */
const turn = (first: number, last: number, more: Partial<Turn> = {}) =>
  turnOf(
    Array.from({ length: last - first + 1 }, (_, index) =>
      index === 0 ? userAt(first, `Asks at ${first}`) : itemAt(first + index, says(`Says at ${first + index}`)),
    ),
    more,
  );
/** What the server tells of a thread that somebody has opened. */
const told = (turns: ReadonlyArray<Turn>, view: ThreadView = EMPTY, after = 0, branchId = main) =>
  advance(advance(view, { _tag: "Turns", branchId, after, turns }), { _tag: "State", state: "idle" });

/** All of what is kept: the end, and what is before it, until there is no more. */
const allOf = Effect.fnUntraced(function* (threadId: ThreadId) {
  const kept = keptThread(threadId);
  let view = yield* kept.begin();
  const begun = view;
  while (view !== undefined) {
    const gap = view.gaps.at(-1);
    const window = gap && (yield* kept.before(gap.upTo));
    if (gap === undefined || window === undefined) {
      break;
    }
    view = withWindow(view, gap, window);
  }
  return { begun, view, kept };
});
const partOf = (threadId: ThreadId, part: string) =>
  Effect.map(
    store.keys,
    (keys) =>
      keys.find((key) => key.startsWith("part/") && key.endsWith(`/${encodeURIComponent(threadId)}/${part}`)) ?? "",
  );
const itemsIn = (view: ThreadView | undefined) => view?.turns.reduce((sum, { items }) => sum + items.length, 0);

/** Of 700 items: short turns, a very long one, and what a branch has left out between two. */
const LONG = [
  ...Array.from({ length: 20 }, (_, index) => turn(index * 10 + 1, index * 10 + 10, { ordinal: index + 1 })),
  turn(201, 640, { ordinal: 21, context: 9000 }),
  ...Array.from({ length: 6 }, (_, index) => turn(index * 10 + 681, index * 10 + 690, { ordinal: index + 22 })),
];

it.effect("has the end of a long thread at once, and all else as somebody scrolls on", () =>
  Effect.gen(function* () {
    const id = ThreadId.make("long");
    const view = told(LONG);
    yield* keptThread(id).write(view);
    const { begun, view: all } = yield* allOf(id);
    expect(itemsIn(begun)).toBeLessThan(200);
    // What was said since is asked for from there on.
    expect(begun && cursorOf(begun)).toEqual({ branchId: main, position: 740 });
    // Nobody knows yet whether it is so now.
    expect(all).toEqual({ ...view, isKept: true });
  }),
);

it.effect("writes only what is new, and keeps what nobody has scrolled to", () =>
  Effect.gen(function* () {
    const id = ThreadId.make("goes on");
    yield* keptThread(id).write(told(LONG));
    const kept = keptThread(id);
    const begun = yield* kept.begin();
    // One that is beyond what was read, and one that is in it.
    const [early, late] = [yield* partOf(id, "2"), yield* partOf(id, "22")];
    yield* store.set(early, "as it was");
    yield* store.set(late, "as it was");
    const next = [turn(741, 745, { ordinal: 28 })];
    if (begun !== undefined) {
      yield* kept.write(told(next, begun, 740));
    }
    expect([yield* store.get(early), yield* store.get(late)]).toEqual(["as it was", "as it was"]);
    expect((yield* keptThread(id).begin())?.turns.at(-1)).toEqual(next[0]);
  }),
);

it.effect("keeps only the end of a thread that has begun anew, and nothing from before a gap", () =>
  Effect.gen(function* () {
    const id = ThreadId.make("anew");
    yield* keptThread(id).write(told(LONG));
    const kept = keptThread(id);
    const begun = yield* kept.begin();
    // Where a block ends too, so that nothing else tells that there is something between.
    const after = 32 * 40;
    const now = [turn(after + 1, after + 9, { ordinal: 90 })];
    kept.letGo();
    expect(yield* kept.before(after)).toBeUndefined();
    yield* kept.write(advance(begun ?? EMPTY, { _tag: "Turns", branchId: main, after, turns: now, isAnew: true }));
    const { view } = yield* allOf(id);
    expect(view?.turns).toEqual(now);
    expect(view?.gaps).toEqual([{ after: 0, upTo: after }]);
  }),
);

it.effect("shows the branch that the thread has now, and nothing of the one before", () =>
  Effect.gen(function* () {
    const id = ThreadId.make("branches");
    const first = keptThread(id);
    const before = told([turn(1, 30), turn(31, 60), turn(61, 90)]);
    yield* first.write(before);
    // The second message was written anew.
    const now = told([turn(91, 100)], before, 30, other);
    yield* first.write(now);
    expect((yield* allOf(id)).view).toEqual({ ...now, isKept: true });
    expect(yield* partOf(id, "2")).toContain("/2");
    expect(yield* partOf(id, "1")).toBe("");
  }),
);

it.effect("ends where a part is missing or another than it should be, and asks the server for what is before", () =>
  Effect.gen(function* () {
    const id = ThreadId.make("broken");
    yield* keptThread(id).write(told(LONG));
    yield* store.remove(yield* partOf(id, "10"));
    const { view, kept } = yield* allOf(id);
    expect(view?.gaps).toEqual([{ after: 0, upTo: 352 }]);
    expect(view && gapAt(view, 352)).toBeDefined();
    expect(view?.turns[0]?.items[0]?.position).toBe(353);
    // It goes on from there, and has nothing left that is of no use.
    if (view !== undefined) {
      yield* kept.write(view);
    }
    expect(yield* partOf(id, "3")).toBe("");
    // Without its end, nobody knows what it has.
    yield* store.remove(yield* partOf(id, "23"));
    expect(yield* keptThread(id).begin()).toBeUndefined();
  }),
);

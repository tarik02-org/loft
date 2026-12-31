import type { ProjectId } from "@loft/domain/Project";
import type { BranchId, ThreadId, TurnState } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { EndedTurnStore } from "../../../src/outside/EndedTurnStore.ts";
import type { EndedTurn, Place, TurnsOf } from "../../../src/outside/EndedTurnStore.ts";

interface Here {
  readonly id: ThreadId;
  readonly projectId: ProjectId;
}
/** Threads with their turns, wherever they are kept. */
export class TurnGround extends Context.Service<
  TurnGround,
  {
    readonly thread: (parent?: Here) => Effect.Effect<Here>;
    /** A version of a thread, with turns that begin at these positions and ended so long ago; none for one that goes on. */
    readonly branch: (
      thread: Here,
      turns: ReadonlyArray<{ readonly first: number; readonly state: TurnState; readonly ago?: number }>,
    ) => Effect.Effect<BranchId>;
  }
>()("@loft/server/test/TurnGround") {}

const START: Place = { at: "0", key: "" };
const LAG = 1000;
const placeOf = ({ at, key }: EndedTurn): Place => ({ at, key });
const firsts = (all: ReadonlyArray<EndedTurn>) => all.map(({ first }) => first);

/** What a store of ended turns promises, wherever it keeps them. */
export const endedTurnStoreContract = <E>(where: Layer.Layer<EndedTurnStore | TurnGround, E>) => {
  layer(where)("a store of ended turns", (it) => {
    const after = Effect.fnUntraced(function* (
      of: Pick<TurnsOf, "projectIds"> & Partial<TurnsOf>,
      place = START,
      most = 100,
    ) {
      return yield* (yield* EndedTurnStore).after({ onlyFailed: false, ...of }, place, most, LAG);
    });

    it.effect("tells them in the order in which they ended, from a place on, in all versions of a thread", () =>
      Effect.gen(function* () {
        yield* TestClock.adjust("1 hour");
        const { thread, branch } = yield* TurnGround;
        const [one, two] = [yield* thread(), yield* thread()];
        const old = yield* branch(one, [
          { first: 1, state: "done", ago: 9000 },
          { first: 5, state: "stopped", ago: 5000 },
          { first: 8, state: "running" },
        ]);
        yield* branch(one, [{ first: 3, state: "failed", ago: 3000 }]);
        yield* branch(two, [{ first: 2, state: "done", ago: 7000 }]);
        const projectIds = [one.projectId, two.projectId];
        const all = yield* after({ projectIds });
        const some = yield* after({ projectIds }, START, 2);
        const last = some.at(-1);
        const rest = yield* after({ projectIds }, last === undefined ? START : placeOf(last));
        expect(firsts(all)).toEqual([1, 2, 5, 3]);
        expect(all[0]).toMatchObject({ threadId: one.id, branchId: old, next: 5, hasFailed: false });
        expect(all.map(({ next }) => next)).toEqual([5, null, 8, null]);
        expect(all.map(({ hasFailed }) => hasFailed)).toEqual([false, false, false, true]);
        expect(firsts(some)).toEqual([1, 2]);
        expect(rest).toEqual(all.slice(2));
      }),
    );

    it.effect("tells of these projects only, and of a subagent only where it is meant", () =>
      Effect.gen(function* () {
        yield* TestClock.adjust("1 hour");
        const { thread, branch } = yield* TurnGround;
        const [one, other] = [yield* thread(), yield* thread()];
        const child = yield* thread(one);
        yield* branch(one, [{ first: 1, state: "failed", ago: 9000 }]);
        yield* branch(child, [{ first: 2, state: "done", ago: 8000 }]);
        yield* branch(other, [{ first: 3, state: "done", ago: 7000 }]);
        const projectIds = [one.projectId];
        expect(firsts(yield* after({ projectIds }))).toEqual([1]);
        expect(firsts(yield* after({ projectIds, threadId: child.id }))).toEqual([2]);
        expect(firsts(yield* after({ projectIds, threadId: other.id }))).toEqual([]);
        expect(firsts(yield* after({ projectIds: [one.projectId, other.projectId], onlyFailed: true }))).toEqual([1]);
        expect(yield* after({ projectIds: [] })).toEqual([]);
      }),
    );

    it.effect("leaves for later what has only just ended, and says by which time it goes", () =>
      Effect.gen(function* () {
        yield* TestClock.adjust("1 hour");
        const { thread, branch } = yield* TurnGround;
        const { now } = yield* EndedTurnStore;
        const one = yield* thread();
        yield* branch(one, [
          { first: 1, state: "done", ago: 60_000 },
          { first: 4, state: "done", ago: 0 },
        ]);
        const all = yield* after({ projectIds: [one.projectId] });
        expect(firsts(all)).toEqual([1]);
        const ago = Number(yield* now) - Number(all[0]?.at);
        expect(ago / 1000).toBeGreaterThanOrEqual(60_000);
        expect(ago / 1000).toBeLessThan(120_000);
      }),
    );
  });
};

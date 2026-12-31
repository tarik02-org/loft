import { passing, waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import type { ConnectionRows } from "../contract/connectionRows.ts";

interface Server<One> extends ConnectionRows {
  readonly list: Effect.Effect<ReadonlyArray<One>>;
}
interface Shown {
  readonly id: string;
  readonly isHeard: boolean;
  readonly problem: string | null;
  readonly needsPerson: boolean;
}

/**
 * What two servers see of one connection, which only one of them has at a time, as it is heard, lost, taken over and
 * removed. The same wherever the rows are.
 */
export const heardByTwo = Effect.fnUntraced(function* <One extends Shown>(
  [one, two]: readonly [Server<One>, Server<One>],
  id: string,
) {
  const seen = Effect.map(two.list, (all) =>
    all.flatMap(({ id: found, isHeard, problem, needsPerson }) =>
      found === id ? [{ isHeard, problem, needsPerson }] : [],
    ),
  );
  // Nobody has it yet, so nobody can hear it, whatever is said.
  yield* one.heard(id);
  const ofNobody = yield* seen;
  const holders: Array<string> = [];
  const holding = (server: Server<One>, name: string) =>
    Effect.forkChild(
      server.whileHolding(
        id,
        Effect.andThen(
          Effect.sync(() => holders.push(name)),
          Effect.never,
        ),
      ),
      { startImmediately: true },
    );
  const heldBy = (count: number) =>
    Effect.sync(() => holders.slice()).pipe(
      passing("5 seconds"),
      waitUntil(`${count} to have had it`, (all) => all.length >= count),
    );
  const [first] = [yield* holding(one, "one"), yield* heldBy(1)];
  const second = yield* holding(two, "two");
  yield* one.heard(id);
  const heard = yield* seen;
  yield* one.notHeard(id, { problem: "Away", needsPerson: true });
  const lost = yield* seen;
  yield* one.heard(id);
  const again = yield* seen;
  const before = holders.slice();
  // It says so as it goes, and the other one need not wait.
  yield* Fiber.interrupt(first);
  const left = yield* seen;
  yield* heldBy(2);
  const taken = yield* seen;
  yield* Fiber.interrupt(second);
  yield* one.remove(id);
  return { ofNobody, heard, lost, again, before, left, taken, holders, removed: yield* seen };
});
/** What has to come of that. */
export const HEARD_BY_TWO = {
  ofNobody: [{ isHeard: false, problem: null, needsPerson: false }],
  heard: [{ isHeard: true, problem: null, needsPerson: false }],
  lost: [{ isHeard: false, problem: "Away", needsPerson: true }],
  again: [{ isHeard: true, problem: null, needsPerson: false }],
  before: ["one"],
  left: [{ isHeard: false, problem: null, needsPerson: false }],
  /** The other one has it, and has heard nothing yet. */
  taken: [{ isHeard: false, problem: null, needsPerson: false }],
  holders: ["one", "two"],
  removed: [],
};

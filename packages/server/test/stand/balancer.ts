import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";

import { isServerWell } from "./health.ts";
import { makeLink } from "./links.ts";
import type { Place } from "./links.ts";

/** As a proxy is usually set up: one that did not answer twice gets nothing more until it does. */
const LOOKS = "1 second";
const PATIENCE = "2 seconds";
const MISSES = 2;

/** Sends each connection to the next server that is well. There are no sticky sessions, and clients keep none open. */
export const makeBalancer = Effect.fn("makeBalancer")(function* (at: Place, servers: ReadonlyArray<Place>) {
  const missed = yield* Ref.make<ReadonlyMap<Place, number>>(new Map(servers.map((one) => [one, MISSES])));
  const turn = yield* Ref.make(0);

  const look = Effect.fnUntraced(function* (one: Place) {
    const isWell = yield* isServerWell(one, PATIENCE);
    yield* Ref.update(missed, (all) => new Map(all).set(one, isWell ? 0 : (all.get(one) ?? 0) + 1));
  });
  yield* Effect.forEach(
    servers,
    (one) => Effect.forkScoped(Effect.repeat(look(one), Schedule.spaced(LOOKS)), { startImmediately: true }),
    { discard: true },
  );

  const well = Effect.map(Ref.get(missed), (all) => servers.filter((one) => (all.get(one) ?? 0) < MISSES));
  const next = Effect.gen(function* () {
    const there = yield* well;
    const nth = yield* Ref.getAndUpdate(turn, (count) => count + 1);
    return there[nth % Math.max(there.length, 1)];
  });

  yield* makeLink(at, next);
  return { well };
});

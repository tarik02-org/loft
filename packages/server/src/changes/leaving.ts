import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";

import { Stopping } from "../site/Stopping.ts";
import { listenTo } from "./listen.ts";
import { LEAVING } from "./watchedTables.ts";

/**
 * Has all servers on the database see that this one stops, for as long as it is there: `hasAnother` counts those. Two
 * that stop together would else wait for each other. PostgreSQL forgets it with the connection, also of one that is
 * killed.
 */
export const LeavingLive = Layer.effectDiscard(
  Effect.gen(function* () {
    const { begun } = yield* Stopping;
    yield* Effect.andThen(
      begun,
      Effect.flatMap(listenTo(LEAVING), ({ next }) => Effect.forever(next)).pipe(
        Effect.scoped,
        Effect.ignore({ log: "Debug", message: "Other servers do not know that this one stops" }),
        Effect.repeat(Schedule.spaced(Duration.seconds(5))),
      ),
    ).pipe(Effect.forkScoped);
  }),
);

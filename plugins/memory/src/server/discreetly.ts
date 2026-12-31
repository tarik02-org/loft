import { orDieAway } from "@loft/database/Store";
import { discreetlyOf } from "@loft/database/statements";
import type * as Effect from "effect/Effect";

const discreetly = discreetlyOf("MemoriesBroke", "memories");

/** Nobody can do anything about the database, and nobody is to read in the log what it said. */
export const quietly = <A, E, R>(effect: Effect.Effect<A, E, R>) => discreetly(orDieAway(effect));

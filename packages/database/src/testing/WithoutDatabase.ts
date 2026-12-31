import { makeCompiler } from "@effect/sql-pg/PgClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

const refused = Effect.die(new Error("A statement was asked for where there is no database"));

/**
 * For a service whose stores are in memory, and which does several things together or waits for a transaction to end. A
 * transaction begins and ends, but nothing in it is taken back, nobody else is in its way, and any statement is a defect.
 */
export const WithoutDatabase = Layer.effect(
  SqlClient.SqlClient,
  SqlClient.make({
    acquirer: Effect.succeed({
      execute: () => refused,
      executeRaw: () => refused,
      executeStream: () => Stream.fromEffect(refused),
      executeValues: () => refused,
      executeValuesUnprepared: () => refused,
      // Only what begins and ends a transaction comes here. It takes a moment, as no database answers at once: what goes on
      // beside it gets its turn.
      executeUnprepared: () => Effect.as(Effect.yieldNow, []),
    }),
    compiler: makeCompiler(),
    driver: "nowhere",
    spanAttributes: [],
  }),
).pipe(Layer.provide(Reactivity.layer));

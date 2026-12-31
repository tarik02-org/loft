import * as NodeServices from "@effect/platform-node/NodeServices";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { modelIdOf } from "@loft/domain/Model";
import { PluginId } from "@loft/domain/Plugin";
import { makeStandIn } from "@loft/plugin-claude/testing/standIn";
import type { StandIn } from "@loft/plugin-claude/testing/standIn";
import { Harnesses } from "@loft/plugin/server/Harnesses";
import type { HarnessPlace, PlacedHarness } from "@loft/plugin/server/Harnesses";
import { schemaOf } from "@loft/plugin/server/Tables";
import { BOAT, EnvironmentsHere } from "@loft/plugin/testing/environmentHere";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as SqlClient from "effect/sql/SqlClient";

import { migrations } from "../src/server/migrations.ts";
import { KIND } from "../src/server/openCode.ts";
import { makeAccount, MODEL } from "../src/testing/account.ts";

// A machine where somebody has set OpenCode up: this one.

export const MODEL_THERE = modelIdOf("boat", MODEL);

export class Api extends Context.Service<Api, StandIn>()("test/Api") {}
export class There extends Context.Service<There, HarnessPlace & PlacedHarness & { readonly program: string }>()(
  "test/There",
) {}

export const makeHarness = Effect.fnUntraced(function* (url?: string) {
  return { name: "boat", kind: KIND, environment: BOAT, models: [], ...(yield* makeAccount(url)) };
});

export const migrateTables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE SCHEMA ${sql(schemaOf(PluginId.make("opencode")))}`;
  yield* Effect.forEach(Object.values(migrations), (migration) => migration, { discard: true });
});

export const WithProgram = Layer.mergeAll(
  Layer.provideMerge(Layer.effectDiscard(migrateTables), DatabaseTest),
  FetchHttpClient.layer,
  Layer.unwrap(Effect.map(There, (there) => Layer.mock(Harnesses, { there: Effect.succeed([there]) }))),
).pipe(
  Layer.provideMerge(
    Layer.effect(
      There,
      Effect.flatMap(Api, ({ url }) => makeHarness(url)),
    ),
  ),
  Layer.provideMerge(Layer.effect(Api, makeStandIn())),
  Layer.provideMerge(Layer.provideMerge(EnvironmentsHere, NodeServices.layer)),
);

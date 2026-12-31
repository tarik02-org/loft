import * as NodeServices from "@effect/platform-node/NodeServices";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { ModelId } from "@loft/domain/Model";
import { PluginId } from "@loft/domain/Plugin";
import { Harnesses } from "@loft/plugin/server/Harnesses";
import type { PlacedHarness } from "@loft/plugin/server/Harnesses";
import { Models } from "@loft/plugin/server/Models";
import type { ModelProvider } from "@loft/plugin/server/Models";
import { schemaOf } from "@loft/plugin/server/Tables";
import { EnvironmentsHere } from "@loft/plugin/testing/environmentHere";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as SqlClient from "effect/sql/SqlClient";

import { migrations } from "../src/server/migrations.ts";

export const KEY = "sk-of-the-stand-in";

export const providerAt = (baseUrl: string): ModelProvider => ({
  name: "standin",
  key: Redacted.make(KEY),
  headers: {},
  models: [
    "claude-opus-5-6",
    "claude-sonnet-5-6",
    "claude-haiku-5-5",
    "claude-fable-5",
    "claude-opus-5",
    "claude-sonnet-5",
    "claude-haiku-4-5",
  ].map((id) => ({
    id,
    name: id,
    protocol: "anthropic-messages",
    baseUrl,
    window: null,
    longestInput: null,
    longestAnswer: null,
    efforts: null,
    takes: null,
    makes: null,
    price: null,
  })),
});

export const MODEL = ModelId.make("standin/claude-opus-5-6");

export const migrateTables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE SCHEMA ${sql(schemaOf(PluginId.make("claude")))}`;
  yield* Effect.forEach(Object.values(migrations), (migration) => migration, { discard: true });
});

/** What the engine needs of a server, over a database of its own. */
export const servicesWith = (
  providers: Effect.Effect<ReadonlyArray<ModelProvider>>,
  harnesses: Effect.Effect<ReadonlyArray<PlacedHarness>> = Effect.succeed([]),
) =>
  Layer.mergeAll(
    Layer.provideMerge(Layer.effectDiscard(migrateTables), DatabaseTest),
    Layer.provideMerge(EnvironmentsHere, NodeServices.layer),
    FetchHttpClient.layer,
    Layer.mock(Models, { providers }),
    Layer.mock(Harnesses, { there: harnesses }),
  );

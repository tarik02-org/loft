import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { serviceAt } from "@loft/domain/modelNames";
import * as JsonText from "@loft/utils/JsonText";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { ServiceDocument, serviceOf } from "../src/server/documents.ts";
import { Snapshot } from "../src/server/Knowledge.ts";
import { ask, readIndex, readMakers } from "../src/server/site.ts";

// Writes the snapshot that comes with Loft anew: `pnpm --filter @loft/plugin-models-dev renew`.

const SITE = "https://models.dev";
const FILE = new URL("../src/server/snapshot.json", import.meta.url).pathname;

/** Makers of models, whose prices count through any gateway, and services that many people use. */
const SERVICES: ReadonlySet<string> = new Set([
  "alibaba",
  "anthropic",
  "cerebras",
  "cohere",
  "deepseek",
  "fireworks-ai",
  "google",
  "groq",
  "minimax",
  "mistral",
  "moonshotai",
  "openai",
  "openrouter",
  "togetherai",
  "xai",
  "xiaomi",
  "zai",
  "zhipuai",
]);

const decodeAll = Schema.decodeEffect(Schema.fromJsonString(Schema.Record(Schema.String, ServiceDocument)));
const encodeSnapshot = Schema.encodeEffect(Snapshot);

const renew = Effect.gen(function* () {
  const hashes = yield* readIndex(SITE);
  const makers = yield* Effect.fromNullishOr(yield* readMakers(SITE, null));
  const { text } = yield* Effect.fromNullishOr(yield* ask(SITE, "/experimental/v2.0/api.json", null));
  const all = Object.values(yield* decodeAll(text)).flatMap((document) => serviceOf(document) ?? []);
  const addresses = Map.groupBy(
    all
      .flatMap(({ id, speaks }) =>
        [...new Set(speaks.map(({ baseUrl }) => serviceAt(baseUrl)))].map((at) => ({ id, at })),
      )
      // A plan is at the same address as the service itself, which has the longer list and the shorter name.
      .toSorted((one, other) => one.id.length - other.id.length || one.id.localeCompare(other.id, "en")),
    ({ at }) => at,
  );
  const { services, ...rest } = yield* encodeSnapshot({
    taken: DateTime.formatIso(yield* DateTime.now),
    addresses: Object.fromEntries(
      [...addresses]
        .map(([at, there]) => [at, there.map(({ id }) => id)] as const)
        .toSorted(([one], [other]) => one.localeCompare(other, "en")),
    ),
    makers,
    services: all.flatMap((data) => {
      const version = hashes.get(data.id);
      return SERVICES.has(data.id) && version !== undefined ? [{ version, data }] : [];
    }),
  });
  // A line for each service, so that a diff can be read.
  const lines = services.map((service) => JsonText.of(service)).join(",\n");
  const file = `${JsonText.of(rest).slice(0, -1)},"services":[\n${lines}\n]}\n`;
  yield* (yield* FileSystem.FileSystem).writeFileString(FILE, file);
  yield* Console.log(`${services.length} services, ${makers.data.length} models, ${Math.round(file.length / 1000)} kB`);
});

renew.pipe(Effect.provide(Layer.merge(NodeServices.layer, FetchHttpClient.layer)), NodeRuntime.runMain);

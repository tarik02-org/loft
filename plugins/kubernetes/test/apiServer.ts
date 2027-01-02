import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Yaml from "effect/encoding/Yaml";

import { createCoreV1NamespacedServiceAccountToken } from "@distilled.cloud/kubernetes/core";

import type { JsonObject } from "../src/server/object.ts";
import * as Operations from "../src/server/api/operations.ts";
import { makeClusterApi, pathOf } from "../src/server/api/ClusterApi.ts";
import { directly, makeConnecting } from "../src/server/api/connecting.ts";
import { ofManifest } from "../src/server/api/discovery.ts";
import { objectIn } from "../src/server/object.ts";

// A real API server, where somebody runs one: see `docs/internals/testing.md`. It has no controllers and no nodes, so
// what these would write, the tests do. Never one that somebody uses.

export const isThere = process.env["LOFT_TEST_KUBERNETES"] !== undefined;

export const apiServer = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const address = yield* Config.NonEmptyString("LOFT_TEST_KUBERNETES");
  const token = yield* Config.NonEmptyString("LOFT_TEST_KUBERNETES_TOKEN");
  const ca = yield* fs.readFileString(yield* Config.NonEmptyString("LOFT_TEST_KUBERNETES_CA"));
  return { address, ca, token };
}).pipe(Effect.orDie);

const readManifests = Schema.decodeUnknownSync(Schema.Array(Schema.JsonObject));
const readMade = Schema.decodeUnknownEffect(
  Schema.Struct({
    metadata: Schema.Struct({ uid: Schema.String, generation: Schema.optionalKey(Schema.Finite) }),
  }),
);
const readHead = Schema.decodeUnknownEffect(
  Schema.Struct({
    apiVersion: Schema.String,
    kind: Schema.String,
    metadata: Schema.Struct({ name: Schema.String, namespace: Schema.optionalKey(Schema.String) }),
  }),
);

/** Applies things there as somebody else than Loft, with the status that a controller would write. */
export const applyAs = Effect.fnUntraced(function* (at: Effect.Success<typeof apiServer>) {
  const connecting = yield* makeConnecting({ ...at, serverName: null }, directly);
  const { ask, kinds } = makeClusterApi({
    address: at.address,
    token: Effect.succeed(Redacted.make(at.token)),
    connecting: Effect.succeed(connecting),
    heard: () => Effect.void,
  });
  const all = yield* kinds;
  const apply = Effect.fnUntraced(function* (fieldManager: string, object: JsonObject) {
    const { apiVersion, kind: called, metadata } = yield* readHead(object);
    const kind = ofManifest(all, apiVersion, called);
    if (kind === undefined) {
      return yield* Effect.die(new Error(`There is no ${called}`));
    }
    const { status, ...body } = object;
    const path = pathOf(kind, metadata.namespace, metadata.name);
    const sent = { contentType: "application/apply-patch+yaml", fieldManager, force: true } as const;
    const made = yield* readMade(yield* ask(Operations.apply({ ...sent, path, body }), { what: path }));
    if (status !== undefined) {
      // It was changed before, by this test or another one.
      const observedGeneration = made.metadata.generation ?? 1;
      const seen = objectIn(object, "status")?.["observedGeneration"] === undefined ? {} : { observedGeneration };
      const own = { apiVersion, kind: kind.kind, metadata, status: { ...objectIn(object, "status"), ...seen } };
      yield* ask(Operations.apply({ ...sent, path: `${path}/status`, body: own }), { what: `${path}/status` });
    }
    return made.metadata.uid;
  }, Effect.orDie);
  return Object.assign(apply, {
    /** Applies a manifest of the guide, and makes a token as its Secret would have one. */
    tokenOf: Effect.fnUntraced(function* (manifest: string, name: string) {
      for (const one of readManifests(Result.getOrThrow(Yaml.parseAll(manifest)))) {
        yield* apply("somebody", one);
      }
      const { status } = yield* Effect.orDie(
        ask(createCoreV1NamespacedServiceAccountToken({ namespace: "loft", name, spec: { audiences: [] } }), {
          what: "A token",
        }),
      );
      const token = status?.token ?? "";
      return Redacted.isRedacted(token) ? Redacted.value(token) : token;
    }),
  });
});

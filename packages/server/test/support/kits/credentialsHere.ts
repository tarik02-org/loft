import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import type { SecretUse } from "@loft/domain/Secret";
import type { ZoneId } from "@loft/domain/Zone";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";

import { CredentialPlacesLive } from "../../../src/credentials/CredentialPlacesLive.ts";
import { Credentials } from "../../../src/credentials/Credentials.ts";
import { makeCredentials } from "../../../src/credentials/CredentialsLive.ts";
import { credentialStoreTest } from "../../../src/credentials/CredentialStoreTest.ts";
import { CredentialUses } from "../../../src/credentials/CredentialUses.ts";
import { OAuthApps } from "../../../src/credentials/OAuthApps.ts";
import { SecretsLive } from "../../../src/secrets/SecretsLive.ts";
import { DataDirectory } from "../../../src/site/DataDirectory.ts";

/** Seals as the server does, with a key of its own. */
export const SecretsHere = SecretsLive.pipe(
  Layer.provide(
    Layer.effect(
      DataDirectory,
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        return { path: yield* fs.makeTempDirectoryScoped({ prefix: "loft-key-" }) };
      }),
    ),
  ),
  Layer.provide([NodeServices.layer, NodeCrypto.layer]),
);

const UsesHere = Layer.sync(CredentialUses, () => {
  let all: ReadonlyMap<string, ReadonlyArray<SecretUse>> = new Map();
  return CredentialUses.of({
    record: (secret, { by, at = "", threadId = null }) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const before = all.get(secret) ?? [];
        const same = before.find((use) => use.by === by && use.at === at && use.threadId === threadId);
        const use = { by, at, threadId, first: same?.first ?? now, last: now, count: (same?.count ?? 0) + 1 };
        all = new Map([...all, [secret, [use, ...before.filter((one) => one !== same)]]]);
      }),
    all: Effect.sync(() => all),
    forget: (secret) =>
      Effect.sync(() => {
        all = new Map([...all].filter(([one]) => one !== secret));
      }),
  });
});

interface Around {
  readonly zones?: ReadonlySet<ZoneId>;
  /** The apps that people registered at services, and what the services answer. */
  readonly knownAs?: OAuthApps["Service"]["knownAs"];
  /** Those that are kept, in the place of that. */
  readonly apps?: Layer.Layer<OAuthApps>;
  readonly http?: HttpClient.HttpClient;
}
/** Credentials as the server has them, over a store in memory. */
export const credentialsHere = ({ zones = new Set(), knownAs = () => Effect.undefined, apps, http }: Around = {}) =>
  CredentialPlacesLive.pipe(
    Layer.provideMerge(Layer.effect(Credentials, makeCredentials())),
    Layer.provideMerge(
      Layer.mergeAll(
        credentialStoreTest(zones),
        SecretsHere,
        UsesHere,
        apps ?? Layer.mock(OAuthApps, { knownAs }),
        Layer.succeed(
          HttpClient.HttpClient,
          http ?? HttpClient.make(() => Effect.die(new Error("Nobody is to be asked here"))),
        ),
        WithoutDatabase,
      ),
    ),
  );

import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { ConnectionStoreTest } from "../src/credentials/ConnectionStoreTest.ts";
import { credentialStoreTest } from "../src/credentials/CredentialStoreTest.ts";
import { OAuthAppsTest } from "../src/credentials/OAuthAppsTest.ts";
import { ConnectionGround, connectionStoreContract } from "./support/contracts/connectionStore.ts";
import { oauthAppsContract } from "./support/contracts/oauthApps.ts";

oauthAppsContract(OAuthAppsTest);
connectionStoreContract(
  ConnectionStoreTest.pipe(
    Layer.provideMerge(Layer.merge(credentialStoreTest(new Set()), OAuthAppsTest)),
    Layer.merge(Layer.succeed(ConnectionGround, { pass: (days) => TestClock.adjust(`${days} days`) })),
  ),
);

import { McpServerName } from "@loft/domain/McpServer";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { SignInStoreTest } from "../src/credentials/SignInStoreTest.ts";
import { SignInGround, signInStoreContract } from "./support/contracts/signInStore.ts";

signInStoreContract(
  Layer.merge(SignInStoreTest, Layer.succeed(SignInGround, { server: Effect.succeed(McpServerName.make("tides")) })),
);

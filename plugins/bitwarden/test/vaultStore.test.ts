import { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { vaultStoreTest } from "../src/server/VaultStoreTest.ts";
import { VaultGround, vaultStoreContract } from "./vaultStoreContract.ts";

vaultStoreContract(
  Layer.merge(
    vaultStoreTest,
    Layer.succeed(VaultGround, {
      end: () => Effect.asVoid(TestClock.adjust("8 hours")),
      zone: Effect.sync(() => ZoneId.make(crypto.randomUUID())),
    }),
  ),
);

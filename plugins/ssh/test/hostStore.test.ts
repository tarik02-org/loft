import { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { HostStoreTest } from "../src/server/HostStoreTest.ts";
import { HostGround, hostStoreContract } from "./hostStoreContract.ts";

hostStoreContract(
  Layer.merge(HostStoreTest, Layer.succeed(HostGround, { zone: Effect.sync(() => ZoneId.make(crypto.randomUUID())) })),
);

import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ClusterStoreTest } from "../src/server/ClusterStoreTest.ts";
import { WatchStoreTest } from "../src/server/WatchStoreTest.ts";
import { Ground, storeContract } from "./storeContract.ts";

const GroundHere = Layer.succeed(Ground, {
  zone: Effect.sync(() => ZoneId.make(crypto.randomUUID())),
  thread: Effect.sync(() => ThreadId.make(crypto.randomUUID())),
});

storeContract(Layer.mergeAll(ClusterStoreTest, WatchStoreTest, GroundHere));

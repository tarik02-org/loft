import { registerStorageConformance } from "@earendil-works/pi-durable/testing";
import { forFile } from "@loft/domain/testing/forFile";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe, expect, it } from "@effect/vitest";

import { Storages } from "../src/server/storage/Storages.ts";
import { storagesTest } from "../src/server/storage/StoragesTest.ts";

const services = await forFile(Layer.build(storagesTest()));
let sessions = 0;

// What Pi asks of a storage. It takes a promise.
registerStorageConformance({ describe, expect, it }, "the storage in memory", (use) => {
  sessions += 1;
  return Effect.flatMap(Storages, ({ open }) => open({ sessionId: `session-${sessions}` })).pipe(
    Effect.flatMap((storage) => Effect.promise(() => use(storage))),
    Effect.runPromiseWith(services),
  );
});

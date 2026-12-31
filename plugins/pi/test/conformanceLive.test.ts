// @module-tag database
import { registerStorageConformance } from "@earendil-works/pi-durable/testing";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { forFile } from "@loft/domain/testing/forFile";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe, expect, it } from "@effect/vitest";

import { openPgStorage } from "../src/server/storage/PgStorage.ts";
import { migrateTables } from "./tables.ts";

const services = await forFile(Layer.build(Layer.provideMerge(Layer.effectDiscard(migrateTables), DatabaseTest)));
let sessions = 0;

// Every case gets a session of its own in one database, so the suite also covers sessions sharing the tables. It takes a
// promise.
registerStorageConformance({ describe, expect, it }, "PgStorage", (use) => {
  sessions += 1;
  return openPgStorage({ sessionId: `session-${sessions}` }).pipe(
    Effect.flatMap((storage) => Effect.promise(() => use(storage))),
    Effect.runPromiseWith(services),
  );
});

// @module-tag database
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { ModelId } from "@loft/domain/Model";
import { forFile } from "@loft/domain/testing/forFile";
import { engineContract } from "@loft/engine/testing/engineContract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { makePiEngine } from "../src/server/plugin.ts";
import { StoragesLive } from "../src/server/storage/PgStorage.ts";
import { demoModels } from "./demoModels.ts";
import { migrateTables } from "./tables.ts";

const services = await forFile(
  Layer.build(
    Layer.merge(
      StoragesLive.pipe(Layer.provideMerge(Layer.effectDiscard(migrateTables)), Layer.provideMerge(DatabaseTest)),
      // Slow enough to see an answer come.
      demoModels(300),
    ),
  ),
);

engineContract({
  name: "Pi on PostgreSQL",
  model: ModelId.make("demo/echo"),
  make: (use) => Effect.provideContext(Effect.scoped(Effect.flatMap(makePiEngine(), use)), services),
});

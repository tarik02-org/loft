import { ModelId } from "@loft/domain/Model";
import { engineContract } from "@loft/engine/testing/engineContract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { makePiEngine } from "../src/server/plugin.ts";
import { storagesTest } from "../src/server/storage/StoragesTest.ts";
import { demoModels } from "./demoModels.ts";

const around = Layer.merge(storagesTest(new Map()), demoModels(300));

engineContract({
  name: "Pi",
  model: ModelId.make("demo/echo"),
  make: (use) => Effect.provide(Effect.scoped(Effect.flatMap(makePiEngine(), use)), around),
});

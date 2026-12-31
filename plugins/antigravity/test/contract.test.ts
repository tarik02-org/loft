// @module-tag database

import { forFile } from "@loft/domain/testing/forFile";
import { engineContract } from "@loft/engine/testing/engineContract";
import { holdTools } from "@loft/plugin/testing/environmentHere";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe } from "@effect/vitest";

import { makeAntigravity } from "../src/server/plugin.ts";
import { hasProgram } from "../src/testing/account.ts";
import { Api, MODEL_THERE, WithProgram } from "./host.ts";

const services = await forFile(Layer.build(WithProgram));

describe.skipIf(!hasProgram)("with its program", () => {
  engineContract({
    name: "Antigravity",
    model: MODEL_THERE,
    keepsOwnRecord: true,
    hasNoForkPoints: true,
    mayAskOnceMore: true,
    holdTools,
    halt: Effect.flatMap(Api, ({ halt }) => halt).pipe(Effect.provideContext(services)),
    make: (use) =>
      Effect.flatMap(makeAntigravity(), ({ engine }) => use(engine)).pipe(
        Effect.scoped,
        Effect.provideContext(services),
      ),
  });
});

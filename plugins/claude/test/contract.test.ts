// @module-tag database
import { forFile } from "@loft/domain/testing/forFile";
import { engineContract } from "@loft/engine/testing/engineContract";
import { holdTools } from "@loft/plugin/testing/environmentHere";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe } from "@effect/vitest";

import { makePlans } from "../src/server/askingPlans.ts";
import { makeClaudeCode } from "../src/server/claudeCode.ts";
import { makeClaudeEngine } from "../src/server/plugin.ts";
import { findProgram, hasProgram } from "../src/testing/hasProgram.ts";
import { MODEL_THERE, NO_REGISTRY } from "./host.ts";
import { MODEL, providerAt, servicesWith } from "./kit.ts";
import { makeStandIn } from "../src/testing/standIn.ts";
import { Api, There, ThereLive } from "./talk.ts";

const services = await forFile(
  Layer.build(
    Layer.unwrap(
      Effect.gen(function* () {
        const { url } = yield* Api;
        const harness = yield* There;
        return servicesWith(Effect.succeed([providerAt(url)]), Effect.succeed([harness]));
      }),
    ).pipe(Layer.provideMerge(ThereLive), Layer.provideMerge(Layer.effect(Api, makeStandIn()))),
  ),
);

describe.skipIf(!hasProgram).each([
  { name: "Claude Agent", model: MODEL, keepsOwnRecord: false },
  {
    name: "Claude Code where somebody has signed in",
    model: MODEL_THERE,
    keepsOwnRecord: true,
    holdTools,
    startsWithTools: true,
  },
])("with its program", (one) => {
  engineContract({
    ...one,
    halt: Effect.flatMap(Api, ({ halt }) => halt).pipe(Effect.provideContext(services)),
    make: (use) =>
      Effect.gen(function* () {
        const command = yield* Effect.orDie(findProgram);
        return yield* use(
          yield* makeClaudeEngine({
            command: Effect.succeed(command),
            claudeCode: yield* makeClaudeCode(NO_REGISTRY),
            plans: (yield* makePlans()).plans,
            mostPrograms: 4,
            wall: "http://127.0.0.1:9",
            app: "loft/of-the-test",
          }),
        );
      }).pipe(Effect.scoped, Effect.provideContext(services)),
  });
});

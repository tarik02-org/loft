import type * as Thread from "@loft/domain/Thread";
import type { EngineId } from "@loft/domain/Engine";
import * as Effect from "effect/Effect";

import { Projects } from "../projects/Projects.ts";
import { Engines } from "./Engines.ts";

/** The engine that a thread goes on with: its own, or else the one for its model in its place. */
export const engineOf = Effect.fn("engineOf")(function* (
  { model, engine, projectId }: Pick<Thread.Thread, "model" | "engine" | "projectId">,
  preferred?: EngineId,
) {
  if (engine !== null) {
    return engine;
  }
  const { settings } = yield* Effect.orDie((yield* Projects).equipped(projectId));
  return yield* (yield* Engines).offering(settings, model, preferred);
});

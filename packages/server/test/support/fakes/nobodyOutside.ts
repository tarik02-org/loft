import { levelNamed } from "@loft/domain/Level";
import { USUAL_LEVEL } from "@loft/domain/LevelId";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Ceilings } from "../../../src/threads/Ceilings.ts";

/** For a part of the server alone, where no program outside has a hand in anything. */
export const nobodyOutside = Layer.succeed(
  Ceilings,
  Ceilings.of({
    askers: () => Effect.succeed([]),
    of: () => Effect.undefined,
    isForOthers: () => Effect.succeed(false),
    under: () => Effect.undefined,
    levels: () => Effect.succeed([levelNamed([], USUAL_LEVEL)]),
    hadMade: () => Effect.succeed(true),
    behind: () => Effect.succeed([]),
  }),
);

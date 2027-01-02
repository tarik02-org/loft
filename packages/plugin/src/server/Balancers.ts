import type { ModelId } from "@loft/domain/Model";
import type * as Effect from "effect/Effect";

import { Opening } from "../Opening.ts";

/**
 * Chooses for a new thread between the models of a profile that balances by what is left. It is given those that can be
 * used now, in the order of the profile, and answers which one by its place among them, or nothing where it can't say:
 * then they take turns. A start waits for it, so it goes by what is known already.
 */
export class Balancers extends Opening<
  Balancers,
  (models: ReadonlyArray<ModelId>) => Effect.Effect<number | undefined>
>()("@loft/plugin/server/Balancers") {}

import type { Limits, TokenId } from "@loft/domain/Auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { AccessLimits } from "./AccessLimits.ts";

/** `AccessLimits` in memory, of these accesses. One that has run out is not among them, nor one that is turned off. */
export const accessLimitsTest = (accesses: ReadonlyMap<TokenId, Limits | null>) =>
  Layer.succeed(AccessLimits, {
    of: (ids) => Effect.sync(() => ids.map((id) => accesses.get(id) ?? (accesses.has(id) ? null : []))),
  });

import { TokenId } from "@loft/domain/Auth";
import type { Limits } from "@loft/domain/Auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { accessLimitsTest } from "../src/auth/AccessLimitsTest.ts";
import { AccessGround, accessLimitsContract } from "./support/contracts/accessLimits.ts";

const accesses = new Map<TokenId, Limits | null>();
const remove = (id: TokenId) => Effect.sync(() => accesses.delete(id));

accessLimitsContract(
  Layer.merge(
    accessLimitsTest(accesses),
    Layer.succeed(AccessGround, {
      access: (limits) =>
        Effect.sync(() => {
          const id = TokenId.make(crypto.randomUUID());
          accesses.set(id, limits);
          return id;
        }),
      change: (id, limits) => Effect.sync(() => accesses.set(id, limits)),
      remove,
      turn: (id, limits, isOff) => (isOff ? remove(id) : Effect.sync(() => accesses.set(id, limits))),
      end: remove,
    }),
  ),
);

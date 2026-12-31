import type { SaveEnvironment } from "@loft/domain/Environment";
import * as Effect from "effect/Effect";

import type { scriptClient } from "./scriptClient.ts";

/** Variables of a server that has an environment on this machine. */
export const WITH_LOCAL = { LOFT_LOCAL_ENVIRONMENT: "true" };

/** The environment that such a server has made as it started, called and shared as the test needs it. */
export const localAs = Effect.fnUntraced(function* (
  loft: Effect.Success<ReturnType<typeof scriptClient>>,
  said: Omit<SaveEnvironment, "target">,
) {
  const local = (yield* loft["environments.list"]()).find(({ target }) => target._tag === "Local");
  const { id: environmentId } = yield* Effect.fromNullishOr(local);
  return yield* loft["environments.update"]({ environmentId, ...said, target: { _tag: "Local" } });
});

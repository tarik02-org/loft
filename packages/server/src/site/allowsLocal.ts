import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { isOnOwnComputer } from "./ownComputer.ts";

/**
 * Whether commands may run on the machine of the server, where they can read its `secrets.key`. On the person's own
 * computer that is what Loft is there for.
 */
export const allowsLocal = Effect.gen(function* () {
  const said = yield* Config.option(Config.Boolean("LOFT_LOCAL_ENVIRONMENT"));
  return Option.isSome(said) ? said.value : yield* isOnOwnComputer;
});

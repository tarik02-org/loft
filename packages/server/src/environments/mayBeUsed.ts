import type { Environment } from "@loft/domain/Environment";
import { isOffText } from "@loft/domain/TurnedOff";
import * as Effect from "effect/Effect";

import { unavailable } from "./failures.ts";

/** Why nothing may run in one that is turned off, for people and agents. */
export const whyOff = ({ target }: Pick<Environment, "target">): string =>
  target._tag === "Local" ? "It's turned off in Loft's deployment." : isOffText("It");

/** Fails for one in which nothing may run. */
export const mayBeUsed = (environment: Environment) =>
  environment.isTurnedOff !== true
    ? Effect.void
    : unavailable(
        environment,
        "TurnedOff",
        environment.target._tag === "Local"
          ? "it is turned off where Loft is deployed, by LOFT_LOCAL_ENVIRONMENT"
          : "it is turned off in Settings",
      );

import type { Environment, EnvironmentUnavailable } from "@loft/domain/Environment";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** The program `loft` in environments, brought there once for each version. It clears away older ones by itself. */
export class BroughtProgram extends Context.Service<
  BroughtProgram,
  {
    /** Its path there. `begins` is said if it has to be brought, which takes a while. */
    readonly in: <E>(
      environment: Environment,
      begins: Effect.Effect<void, E>,
    ) => Effect.Effect<string, E | EnvironmentUnavailable>;
  }
>()("@loft/server/environments/BroughtProgram") {}

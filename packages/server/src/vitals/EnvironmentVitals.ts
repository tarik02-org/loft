import type { Environment } from "@loft/domain/Environment";
import type { SeenVitals } from "@loft/domain/Vitals";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

/**
 * How environments do, and what makes them: `docs/internals/environments.md`. It is known in the memory of this server
 * alone, for the last hour, and nothing is woken for it.
 */
export class EnvironmentVitals extends Context.Service<
  EnvironmentVitals,
  {
    /** What is known, and then each that was measured. While somebody follows, all are measured every few seconds. */
    readonly follow: Stream.Stream<ReadonlyArray<SeenVitals>>;
    /** Of one as it is now, if it can be asked without making a connection, and else what is known of it. */
    readonly of: (environment: Environment) => Effect.Effect<SeenVitals | undefined>;
  }
>()("@loft/server/vitals/EnvironmentVitals") {}

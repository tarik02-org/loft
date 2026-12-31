import type { Environment, EnvironmentUnavailable } from "@loft/domain/Environment";
import type { HostClosed, HostPort, PortClosed, PortConnection } from "@loft/plugin/server/PortConnection";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

/** The ports that programs in environments listen on, and what else is reached from there. */
export class EnvironmentPorts extends Context.Service<
  EnvironmentPorts,
  {
    /**
     * Connects to one from inside of the environment, on its loopback, until the scope closes. It asks nobody, and wakes
     * nothing.
     */
    readonly connect: (
      environment: Environment,
      port: number,
    ) => Effect.Effect<PortConnection, PortClosed | EnvironmentUnavailable, Scope.Scope>;
    /** Connects to another host from there, in the same way. */
    readonly reach: (
      environment: Environment,
      to: HostPort,
    ) => Effect.Effect<PortConnection, HostClosed | EnvironmentUnavailable, Scope.Scope>;
  }
>()("@loft/server/environments/EnvironmentPorts") {}

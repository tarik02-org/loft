import type * as Environment from "@loft/domain/Environment";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import type { AgentNotServed } from "../credentials/SshAgent.ts";

/** Lets programs in environments work with keys that stay here. */
export class KeyForwarding extends Context.Service<
  KeyForwarding,
  {
    /** Makes a place for a socket, in a folder that only the environment's user can enter. */
    readonly makeSocket: (
      environment: Environment.Environment,
    ) => Effect.Effect<string, Environment.EnvironmentUnavailable>;
    /** Puts a file beside such a socket. */
    readonly write: (
      environment: Environment.Environment,
      path: string,
      text: string,
    ) => Effect.Effect<void, Environment.EnvironmentUnavailable>;
    /**
     * Lets programs there reach what is served at a socket here, such as an SSH agent, until the scope closes. Returns
     * once it works; from then on it is made again by itself after a lost connection.
     */
    readonly offer: (
      environment: Environment.Environment,
      options: {
        readonly socket: string;
        readonly serve: (path: string) => Effect.Effect<void, AgentNotServed, Scope.Scope>;
      },
    ) => Effect.Effect<void, Environment.EnvironmentUnavailable, Scope.Scope>;
    readonly removeSocket: (
      environment: Environment.Environment,
      socket: string,
    ) => Effect.Effect<void, Environment.EnvironmentUnavailable>;
  }
>()("@loft/server/environments/KeyForwarding") {}

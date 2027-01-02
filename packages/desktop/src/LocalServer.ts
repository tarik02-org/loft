import type { LocalServerState } from "@loft/domain/LocalServer";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Server } from "./address.ts";
import type { LocalProgressStep } from "./contract.ts";
import type { ServerProblem } from "./ServerProblem.ts";

/** Loft on this computer, as the app has it: it runs apart from the app, which installs it and signs its person in. */
export class LocalServer extends Context.Service<
  LocalServer,
  {
    /** Whether the app has brought one along. */
    readonly isThere: Effect.Effect<boolean>;
    /** Its current state, or null when unavailable. */
    readonly status: Effect.Effect<LocalServerState | null>;
    /**
     * Has it run, be known to the shell by its key, and the person signed in. Installs it if need be. Who opens it then
     * asks `Servers.needsRestart` first, as for any server: until the shell has begun anew, nobody is signed in.
     */
    readonly bring: (say: (step: LocalProgressStep) => Effect.Effect<void>) => Effect.Effect<Server, ServerProblem>;
    /** Starts the installed service after it was stopped. */
    readonly start: Effect.Effect<void, ServerProblem>;
    /** Stops the service until started again. */
    readonly stop: Effect.Effect<void, ServerProblem>;
    /** Restarts the service. */
    readonly restart: Effect.Effect<void, ServerProblem>;
    /** Has it be the version that the app brings, if that is a newer one. Nobody waits for it, and nobody is told. */
    readonly update: Effect.Effect<void>;
    /** Whether it runs already, so that nobody has to wait for it. */
    readonly isRunning: Effect.Effect<boolean>;
    /** Takes it off this computer. What it keeps stays. */
    readonly remove: Effect.Effect<void, ServerProblem>;
    /** Opens the file with what it says. */
    readonly showLog: Effect.Effect<void>;
  }
>()("@loft/desktop/LocalServer") {}

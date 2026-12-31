import type { CommandShell, NoShell } from "@loft/domain/CommandShell";
import type { Environment, EnvironmentUnavailable } from "@loft/domain/Environment";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

import type { Opened } from "./EnvironmentConnections.ts";
import type { StartTerminal } from "./EnvironmentTerminals.ts";
import type { ShellStart } from "./shellStart.ts";

/** The shells that environments have, and how each runs a command. */
export class EnvironmentShells extends Context.Service<
  EnvironmentShells,
  {
    /** Looks for them, unless that was done since it is connected. */
    readonly found: (environment: Environment) => Effect.Effect<ReadonlyArray<CommandShell>, EnvironmentUnavailable>;
    /** Those where something begins, as nobody has looked there since they are connected, or where others were found. */
    readonly news: Stream.Stream<Environment>;
    /** The one of this name, also if it was installed just now, or the one at this path. */
    readonly named: (
      environment: Environment,
      choice: string,
    ) => Effect.Effect<CommandShell, EnvironmentUnavailable | NoShell>;
    /** The one that a command runs in which names none, where that is not Bash. */
    readonly inPlaceOfBash: (
      environment: Environment,
    ) => Effect.Effect<CommandShell | undefined, EnvironmentUnavailable>;
    /** How a terminal begins; nothing for the shell that the user has there. */
    readonly start: (
      environment: Environment,
      opened: Opened,
      terminal: Pick<StartTerminal, "command" | "shell" | "readsInput" | "tag">,
    ) => Effect.Effect<ShellStart | undefined, EnvironmentUnavailable>;
    /** In Bash and in nothing else, for programs that others speak with. */
    readonly startInBash: (
      environment: Environment,
      opened: Opened,
      command: string,
    ) => Effect.Effect<ShellStart, EnvironmentUnavailable>;
  }
>()("@loft/server/environments/EnvironmentShells") {}

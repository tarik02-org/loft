import type { Connection, RemoteExecutionEnv, RemoteInfo, SshTarget } from "@earendil-works/pi-env";
import type * as Environment from "@loft/domain/Environment";
import * as Context from "effect/Context";
import * as Equal from "effect/Equal";
import type * as Effect from "effect/Effect";

/** Naming a sandbox does not change the machine. */
export const sameTarget = (one: Environment.Target, other: Environment.Target) =>
  one._tag === "Made" && other._tag === "Made" ? one.templateId === other.templateId : Equal.equals(one, other);

/** A connection, and where one is there. */
export interface Opened extends Pick<RemoteInfo, "home" | "os"> {
  /** What `~` is at the beginning of a path. Only on a computer of a person it is not the home folder of what runs there. */
  readonly personHome: string;
  readonly connection: Connection;
}

/** Reaches environments. The one place that knows providers: all else is the same whatever is behind them. */
export class EnvironmentConnections extends Context.Service<
  EnvironmentConnections,
  {
    /** Its connection, which may not be made yet. It starts again by itself after it is lost. */
    readonly to: (
      environment: Environment.Environment,
    ) => Effect.Effect<Connection, Environment.EnvironmentUnavailable>;
    /** Connects if need be, and says where that leads. */
    readonly opened: (
      environment: Environment.Environment,
    ) => Effect.Effect<Opened, Environment.EnvironmentUnavailable>;
    /**
     * Another connection, if the daemon's program was deleted there: the daemon can start no more terminals then. What
     * runs over the one before goes on.
     */
    readonly renewed: (
      environment: Environment.Environment,
      before: Opened,
    ) => Effect.Effect<Opened | undefined, Environment.EnvironmentUnavailable>;
    /** Connects if need be, and asks for something. */
    readonly ask: <A>(
      environment: Environment.Environment,
      use: (connection: Connection) => Promise<A>,
    ) => Effect.Effect<A, Environment.EnvironmentUnavailable>;
    /** Whether there is a connection now. It makes none for that. */
    readonly isOpen: (environment: Environment.Environment) => Effect.Effect<boolean>;
    /** Its files; relative paths start at a folder, or at the user's home. */
    readonly files: (
      environment: Environment.Environment,
      folder?: string,
    ) => Effect.Effect<RemoteExecutionEnv, Environment.EnvironmentUnavailable>;
    /** What ssh is told to reach it. */
    readonly sshTarget: (
      environment: Environment.Environment,
      target: Environment.SshTarget,
    ) => Effect.Effect<SshTarget, Environment.EnvironmentUnavailable>;
    /** Lets go of the connection, as when it is reached another way now. */
    readonly forget: (id: Environment.EnvironmentId) => Effect.Effect<void>;
    readonly status: (
      environment: Environment.Environment,
    ) => Effect.Effect<Environment.Status, Environment.EnvironmentUnavailable>;
    /** The key an SSH host presents, untrusted. */
    readonly scanHostKey: (
      environment: Environment.Environment,
    ) => Effect.Effect<Environment.HostKey, Environment.EnvironmentUnavailable>;
    readonly trustHostKey: (
      environment: Environment.Environment,
      key: Environment.HostKey,
    ) => Effect.Effect<void, Environment.EnvironmentUnavailable>;
  }
>()("@loft/server/environments/EnvironmentConnections") {}

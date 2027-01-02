import type { ConnectionOptions } from "@earendil-works/pi-env";
import type { Computer, Invitation, WaitingComputer } from "@loft/domain/Computer";
import type { ProgramCall } from "@loft/plugin/server/Programs";
import type { Environment, EnvironmentId, EnvironmentUnavailable } from "@loft/domain/Environment";
import type { Vitals } from "@loft/domain/Vitals";
import type { HostClosed, HostPort, PortClosed, PortConnection } from "@loft/plugin/server/PortConnection";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type * as Socket from "effect/socket/Socket";

import type { RunningWord } from "./linkWords.ts";

/** What has to be done above for a computer, where names and zones are known. */
export type Arrival =
  /** It has the word that a person was given, so nobody has to be asked. */
  | (Pick<WaitingComputer, "key" | "name" | "system" | "arch"> & { readonly _tag: "Invited" })
  /** It lets agents see something of it for the first time. */
  | { readonly _tag: "FirstFolder"; readonly id: EnvironmentId };

export interface ComputerCall extends Pick<ProgramCall, "origin" | "pin" | "socket"> {
  /** Where it calls from. */
  readonly address: string;
}

/** The connections of people's own computers, on which Loft Link runs. They call Loft, and it never calls them. */
export class ComputerLinks extends Context.Service<
  ComputerLinks,
  {
    /** Speaks with a computer that has called this address, for as long as it is there. */
    readonly serve: (call: ComputerCall) => Effect.Effect<void, Socket.SocketError, Scope.Scope>;
    /** Those that somebody has allowed. */
    readonly list: Effect.Effect<ReadonlyArray<Computer>>;
    /** Those that are there and that nobody has allowed yet. */
    readonly waiting: Effect.Effect<ReadonlyArray<WaitingComputer>>;
    /** Lets one in that waits, once the store has it. */
    readonly allowed: (key: string, id: EnvironmentId) => Effect.Effect<void>;
    /** Sends one away that waits. It does not call again by itself. */
    readonly deny: (key: string) => Effect.Effect<void>;
    /** Nothing if it is there and may be worked with, and why not otherwise. */
    readonly check: (
      environment: Pick<Environment, "id" | "name">,
      options?: { readonly evenIfPaused?: boolean },
    ) => Effect.Effect<void, EnvironmentUnavailable>;
    /** Says one word to it, if it is there. */
    readonly say: (id: EnvironmentId, word: "pause" | "resume" | "stop" | "newKey") => Effect.Effect<void>;
    /** Has it take a ticket back, if it is there. */
    readonly giveBack: (id: EnvironmentId, path: string) => Effect.Effect<void>;
    /** What agents may read there that its sandbox does not see yet. */
    readonly besides: (id: EnvironmentId) => Effect.Effect<ReadonlyArray<string>>;
    /** The home folder of its person, which is not that of what runs there. Nothing if it does not say so. */
    readonly home: (id: EnvironmentId) => Effect.Effect<string | undefined>;
    /** Ends what goes through those that were removed, and hangs up on them. */
    readonly dismiss: Effect.Effect<void>;
    /** A new word, which takes the place of the one before. */
    readonly invite: Effect.Effect<{ readonly word: string; readonly until: number }>;
    readonly uninvite: Effect.Effect<void>;
    readonly invitation: Effect.Effect<Invitation>;
    /** Waits for the next one. Each is told once. */
    readonly arrival: Effect.Effect<Arrival>;
    /** Those that are there. */
    readonly present: Effect.Effect<ReadonlyArray<EnvironmentId>>;
    /** Tells one what runs there, for who asks at the computer, unless it knows. */
    readonly tellRunning: (id: EnvironmentId, commands: RunningWord["commands"]) => Effect.Effect<void>;
    /** Connects to what listens on a port there, among what agents run, until the scope closes. */
    readonly connect: (
      environment: Pick<Environment, "id" | "name">,
      port: number,
    ) => Effect.Effect<PortConnection, PortClosed | EnvironmentUnavailable, Scope.Scope>;
    /** Connects to another host from there, as far as the rules of the computer let agents there, until the scope closes. */
    readonly reach: (
      environment: Pick<Environment, "id" | "name">,
      to: HostPort,
    ) => Effect.Effect<PortConnection, HostClosed | EnvironmentUnavailable, Scope.Scope>;
    /** Why nothing can be reached through one that is there. Nothing if it can be, or if it is away. */
    readonly whyNoWay: (id: EnvironmentId) => Effect.Effect<string | undefined>;
    /** How it does, as it says itself; nothing if it is not there, or cannot say it. */
    readonly measure: (id: EnvironmentId) => Effect.Effect<Vitals | undefined>;
    /** What stands before a command there that is to leave nothing. Nothing if there can be none. */
    readonly traceless: (
      environment: Pick<Environment, "id" | "name">,
    ) => Effect.Effect<ReadonlyArray<string> | undefined, EnvironmentUnavailable>;
    /** How Pi's connection reaches a daemon there, each time that it starts. One `beside` the sandbox only reads. */
    readonly transport: (
      environment: Pick<Environment, "id" | "name">,
      options?: { readonly beside?: boolean },
    ) => NonNullable<ConnectionOptions["transport"]>;
  }
>()("@loft/server/environments/ComputerLinks") {}

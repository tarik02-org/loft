import type { Environment, EnvironmentUnavailable } from "@loft/domain/Environment";
import type { CallId } from "@loft/domain/CallId";
import type { CopyRule } from "@loft/domain/FileSettings";
import type { CredentialWay } from "@loft/domain/Machine";
import type * as Thread from "@loft/domain/Thread";
import type * as Tool from "@loft/engine/Tool";
import type * as ByteSource from "@loft/utils/ByteSource";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import type { Given } from "../credentials/given.ts";
import type { FilesAt, FilesOfPlace } from "../environments/EnvironmentFiles.ts";
import type { Printed } from "../environments/EnvironmentPrograms.ts";
import type { NewLink } from "../files/Attachments.ts";
import type { CommandEnd } from "../scripts/commandAnswer.ts";

export interface Command {
  /** The approved operation a plugin must name again to follow this terminal. */
  readonly operation?: string;
  readonly command: string;
  readonly cwd?: string | undefined;
  /** As the agent names it. Without it, Bash. */
  readonly shell?: string | undefined;
  readonly timeoutSeconds?: number | undefined;
  /** Whether a person is to type into it. Nobody can in what the project keeps on the server. */
  readonly isInteractive: boolean;
  readonly isStand?: boolean;
  readonly given: Given;
}

interface PlacedFile extends ByteSource.ByteSource<Tool.ToolFailure> {
  /** Where it is, for a link to it; none for what the project keeps on the server, where it may change or go. */
  readonly at?: Pick<NewLink, "environment" | "path" | "modifiedAt">;
}

/** Each one goes over the network on its own. */
export const MAX_COPIED = 1000;

/** Where a call of an agent works: an environment, or what the project keeps on the server. */
export interface Place {
  readonly name: string;
  /** Only attached environments have programs with separate pipes. */
  readonly programs?: {
    readonly environment: Environment;
    readonly wake: Effect.Effect<void, EnvironmentUnavailable, Scope.Scope>;
    readonly folder: (cwd: string | undefined) => string;
    readonly prepare: (
      cwd: string | undefined,
      changesEnv: boolean,
    ) => Effect.Effect<ReadonlyArray<string>, Tool.ToolFailure>;
  };
  /** Whether it is somebody's own computer, or the one that the server runs on: there is far more there than a project. */
  readonly isWholeComputer: boolean;
  /** Fails with the reason where nothing can be done there whatever anybody allows, such as where it is turned off. */
  readonly canBeUsed: Effect.Effect<void, Tool.ToolFailure>;
  /** Runs a program of Loft's own choice in the folder where commands begin, for what it prints. */
  readonly look: (argv: ReadonlyArray<string>) => Effect.Effect<Printed, Tool.ToolFailure>;
  readonly open: Effect.Effect<FilesOfPlace, Tool.ToolFailure>;
  /** To read it a piece at a time, until the scope closes. The place stays awake for as long. */
  readonly openFile: (path: string, maxSize: number) => Effect.Effect<PlacedFile, Tool.ToolFailure, Scope.Scope>;
  /** Creates the folders it needs. */
  readonly writeFile: (
    path: string,
    file: ByteSource.ByteSource<Tool.ToolFailure>,
    beforeWrite: Effect.Effect<void, Tool.ToolFailure>,
  ) => Effect.Effect<void, Tool.ToolFailure>;
  /** What a path names, if there are not more than `most` files, or `MAX_COPIED`. */
  readonly filesAt: (path: string, most?: number) => Effect.Effect<FilesAt, Tool.ToolFailure>;
  readonly makeExecutable: (paths: ReadonlyArray<string>) => Effect.Effect<void, Tool.ToolFailure>;
  /** Whether files that are shown from there are copied. */
  readonly copies: CopyRule;
  /** The ways a command there can be given a credential. */
  readonly gives: ReadonlyArray<CredentialWay>;
  /** Whether the call has started its command, before a restart. */
  readonly begun: (callId: CallId) => Effect.Effect<boolean>;
  /** Fails where the command has no exit code, as it did not come to its end by itself. */
  readonly run: (command: Command, call: Tool.ToolCall) => Effect.Effect<CommandEnd, Tool.ToolFailure>;
}

export class Places extends Context.Service<
  Places,
  {
    /**
     * The place a call names; without a name, the one there is, or the main one. Asked at every call, so what is detached
     * stops being reachable at once. With `isEnvironment` it is one of the environments, and not what the project keeps
     * on the server.
     */
    readonly named: (
      threadId: Thread.ThreadId,
      at: string | undefined,
      isEnvironment?: boolean,
    ) => Effect.Effect<Place, Tool.ToolFailure>;
  }
>()("@loft/server/agent/Places") {}

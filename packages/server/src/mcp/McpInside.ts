import type { Environment } from "@loft/domain/Environment";
import type { McpAt, McpServerName } from "@loft/domain/McpServer";
import type { ThreadId } from "@loft/domain/Thread";
import type { McpAsk } from "@loft/mcp/connect";
import type { McpUnreachable } from "@loft/mcp/McpError";
import type { StartMcpProgram } from "@loft/mcp/pipes";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import type * as Scope from "effect/Scope";

export interface ProgramLog {
  readonly take: (bytes: Uint8Array) => void;
  readonly say: (text: string) => void;
  readonly ended: (exitCode: number) => void;
}

/** What there is to say of the thread that a connection is for, if it is for one. */
export interface ForThread {
  readonly threadId?: ThreadId;
  /** Where its commands begin in that environment. */
  readonly folder?: string | undefined;
  /** Where what a program says beside its answers is to be read, without what it was given. */
  readonly log?: (
    environment: Environment,
    hidden: ReadonlyArray<Redacted.Redacted>,
  ) => Effect.Effect<ProgramLog, never, Scope.Scope>;
}

/** The way to MCP servers in environments. It asks nobody, and wakes nothing. */
export class McpInside extends Context.Service<
  McpInside,
  {
    /** Asks a server from inside of its environment, until the scope closes. It is followed to no other address. */
    readonly asking: (
      at: Extract<McpAt, { readonly _tag: "AddressThere" }>,
    ) => Effect.Effect<McpAsk, McpUnreachable, Scope.Scope>;
    /** Starts one with its variables. That credentials were used for it is written down. */
    readonly program: (
      name: McpServerName,
      at: Extract<McpAt, { readonly _tag: "Command" }>,
      forThread: ForThread,
    ) => StartMcpProgram;
  }
>()("@loft/server/mcp/McpInside") {}

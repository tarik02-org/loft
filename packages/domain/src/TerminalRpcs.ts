import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { NoShell } from "./CommandShell.ts";
import { made } from "./newId.ts";
import { EnvironmentId, EnvironmentUnavailable } from "./Environment.ts";
import { NotFound } from "./error.ts";
import { OpenTerminal, RunningProgram, Terminal, TerminalId } from "./Terminal.ts";
import { ThreadId } from "./Thread.ts";
import { ProjectId } from "./Project.ts";
import { FolderProblem } from "./ProjectFolder.ts";

/** Screens and keyboards are bytes, and have a WebSocket each: `/api/terminals/:terminalId/socket`. */
export class TerminalRpcs extends RpcGroup.make(
  /** Those a thread's agent runs its commands in. */
  Rpc.make("commands", { payload: { threadId: ThreadId }, success: Schema.Array(Terminal), error: NotFound }),
  /** The shells people opened in a project. */
  Rpc.make("shells", { payload: { projectId: ProjectId }, success: Schema.Array(Terminal), error: NotFound }),
  /** All that runs in an environment, whoever began it. */
  Rpc.make("running", { payload: { environmentId: EnvironmentId }, success: Schema.Array(RunningProgram) }),
  /** Whether something runs in a shell beside itself, or nobody can tell. */
  Rpc.make("atWork", { payload: { terminalId: TerminalId }, success: Schema.Boolean, error: EnvironmentUnavailable }),
  Rpc.make("open", {
    payload: { ...made, projectId: ProjectId, ...OpenTerminal.fields },
    success: Terminal,
    error: Schema.Union([NotFound, FolderProblem, NoShell, EnvironmentUnavailable]),
  }),
  /** Opens or resumes a shell in an environment with no project, waking it if asleep. */
  Rpc.make("openAlone", {
    payload: { environmentId: EnvironmentId },
    success: TerminalId,
    error: Schema.Union([NotFound, NoShell, EnvironmentUnavailable]),
  }),
  /** Ends the shell opened alone in an environment, and forgets what was printed there. */
  Rpc.make("closeAlone", {
    payload: { environmentId: EnvironmentId },
    error: EnvironmentUnavailable,
  }),
  /** Kills its program; one a person opened is forgotten too. */
  Rpc.make("close", {
    payload: { terminalId: TerminalId },
    error: Schema.Union([NotFound, EnvironmentUnavailable]),
  }),
).prefix("terminals.") {}

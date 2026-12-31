import { CallId } from "./CallId.ts";
import { ShellChoice } from "./CommandShell.ts";
import * as Schema from "effect/Schema";

import { EnvironmentId } from "./Environment.ts";
import { ThreadId } from "./Thread.ts";
import { ProjectId } from "./Project.ts";
import { FolderId } from "./ProjectFolder.ts";

export const TerminalId = Schema.String.pipe(Schema.brand("TerminalId"));
export type TerminalId = typeof TerminalId.Type;

/** `lost`: the environment no longer has it, as after a reboot. What it printed is kept. */
export const TerminalState = Schema.Literals(["running", "exited", "lost"]);
export type TerminalState = typeof TerminalState.Type;

/** A program in a terminal of an environment. It runs on without the server, and the server keeps what it prints. */
export const Terminal = Schema.Struct({
  id: TerminalId,
  environmentId: EnvironmentId,
  projectId: ProjectId,
  /** None in a terminal that belongs to a project. */
  threadId: Schema.NullOr(ThreadId),
  /** The agent's call that runs in it; none in a terminal a person opened. */
  callId: Schema.NullOr(CallId),
  title: Schema.String,
  state: TerminalState,
  exitCode: Schema.NullOr(Schema.Int),
});
export type Terminal = typeof Terminal.Type;

/** Something that runs in an environment, for who looks at that. */
export const RunningProgram = Schema.Struct({
  terminalId: TerminalId,
  title: Schema.String,
  /** None for a shell that a person opened. */
  thread: Schema.NullOr(Schema.Struct({ id: ThreadId, title: Schema.String })),
});
export type RunningProgram = typeof RunningProgram.Type;

/** A shell for a person. */
export const OpenTerminal = Schema.Struct({
  environmentId: EnvironmentId,
  /** The folder of the project that it begins in; without it, where commands begin there. */
  folderId: Schema.optionalKey(FolderId),
  /** Without it, the one that the environment has for people. */
  shell: Schema.optionalKey(ShellChoice),
});
export type OpenTerminal = typeof OpenTerminal.Type;

/** What a client sends over `GET /api/terminals/:terminalId/socket`. */
export const TerminalInput = Schema.Union([
  Schema.TaggedStruct("Input", { data: Schema.String }),
  Schema.TaggedStruct("Resize", {
    cols: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 1000 })),
    rows: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 })),
  }),
]);
export type TerminalInput = typeof TerminalInput.Type;

/** What it gets back, besides the output itself in binary messages: that no more will come. */
export const TerminalEnded = Schema.TaggedStruct("Ended", {
  state: TerminalState,
  exitCode: Schema.NullOr(Schema.Int),
});
export type TerminalEnded = typeof TerminalEnded.Type;

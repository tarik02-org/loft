import type * as Project from "@loft/domain/Project";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";
import type * as Record from "effect/Record";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

/** The script did not come to its end. */
export class ShellFailed extends Schema.TaggedError<ShellFailed>()("ShellFailed", { message: Schema.String }) {}

export interface ShellCommand {
  readonly projectId: Project.ProjectId;
  readonly command: string;
  /** The home folder without one. */
  readonly cwd?: string | undefined;
  readonly timeout: Duration.Duration;
  /** Variables for the script, whose output the caller masks. */
  readonly env: Readonly<Record<string, Redacted.Redacted>>;
}

/** Runs bash scripts on a project's own files. No program of this machine runs, and nothing reaches the network. */
export class Shell extends Context.Service<
  Shell,
  {
    readonly run: (
      command: ShellCommand,
    ) => Effect.Effect<{ readonly output: string; readonly exitCode: number }, ShellFailed>;
  }
>()("@loft/server/shell/Shell") {}

import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

export type Spawn = ReturnType<ChildProcessSpawner.ChildProcessSpawner["Service"]["spawn"]>;

export const inheritStdio = { stdout: "inherit", stderr: "inherit" } as const;

export const stdin = (text: string) => Stream.succeed(new TextEncoder().encode(text));

export class ProgramFailed extends Schema.TaggedError<ProgramFailed>()("ProgramFailed", {
  program: Schema.String,
  exitCode: Schema.Finite,
}) {
  override get message(): string {
    return `${this.program} ended with ${this.exitCode}`;
  }
}

export const broken = (program: string, exitCode: ChildProcessSpawner.ExitCode) =>
  new ProgramFailed({ program, exitCode });

export const checked = (program: string) =>
  Effect.flatMap(({ exitCode }: ChildProcessSpawner.ChildProcessHandle) =>
    Effect.filterOrFail(
      exitCode,
      (code) => code === 0,
      (code) => broken(program, code),
    ),
  );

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

const successful = (program: string, exitCode: ChildProcessSpawner.ChildProcessHandle["exitCode"]) =>
  Effect.filterOrFail(
    exitCode,
    (code) => code === 0,
    (code) => broken(program, code),
  );

export const checked = (program: string) =>
  Effect.flatMap(({ exitCode }: ChildProcessSpawner.ChildProcessHandle) => successful(program, exitCode));

const text = (stream: ChildProcessSpawner.ChildProcessHandle["stdout"]) => Stream.mkString(Stream.decodeText(stream));

export const collectAll = Effect.flatMap(({ all, exitCode }: ChildProcessSpawner.ChildProcessHandle) =>
  Effect.all({ all: text(all), exitCode }, { concurrency: "unbounded" }),
);

export const collectOutputs = Effect.flatMap(({ stdout, stderr, exitCode }: ChildProcessSpawner.ChildProcessHandle) =>
  Effect.all({ stdout: text(stdout), stderr: text(stderr), exitCode }, { concurrency: "unbounded" }),
);

export const checkedText = (program: string) =>
  Effect.flatMap(({ stdout, stderr, exitCode }: ChildProcessSpawner.ChildProcessHandle) =>
    Effect.all([text(stdout), Stream.runDrain(stderr), successful(program, exitCode)], {
      concurrency: "unbounded",
    }).pipe(Effect.map(([output]) => output)),
  );

import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

class PackFailed extends Schema.TaggedError<PackFailed>()("PackFailed", { exitCode: Schema.Finite }) {
  override get message(): string {
    return `vp pack ended with ${this.exitCode}`;
  }
}

/** Runs `vp pack` in that folder. */
export const pack = Effect.fn("pack")(function* (cwd: string, env: Readonly<Record<string, string>> = {}) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const exitCode = yield* spawner.exitCode(
    ChildProcess.make("vp", ["pack"], { cwd, env, extendEnv: true, stdout: "inherit", stderr: "inherit" }),
  );
  if (exitCode !== 0) {
    return yield* new PackFailed({ exitCode });
  }
});

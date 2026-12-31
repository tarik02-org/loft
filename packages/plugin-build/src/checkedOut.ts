import type { BuildSource } from "@loft/domain/Update";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

/** What a build is made of, with the time of its commit. In CI the checkout is another user's, which git refuses otherwise. */
export const checkedOut = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const git = (...args: ReadonlyArray<string>) =>
    Effect.map(
      spawner.string(ChildProcess.make("git", ["-c", "safe.directory=*", ...args], { cwd: import.meta.dirname })),
      (text) => text.trim(),
    );
  const branch = yield* git("branch", "--show-current");
  const source: BuildSource = {
    branch: branch === "" ? null : branch,
    commit: yield* git("describe", "--always", "--dirty", "--exclude=*"),
  };
  return { ...source, built: DateTime.makeUnsafe(Number(yield* git("log", "-1", "--format=%ct")) * 1000) };
});

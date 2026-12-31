import * as ChildProcessUtils from "@loft/utils/ChildProcessUtils";
import type { BuildSource } from "@loft/domain/Update";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

/** What a build is made of, with the time of its commit. In CI the checkout is another user's, which git refuses otherwise. */
export const checkedOut = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const options = { cwd: import.meta.dirname };
  const args = ["-c", "safe.directory=*"];
  const branchName = ChildProcess.make("git", [...args, "branch", "--show-current"], options);
  const describe = ChildProcess.make("git", [...args, "describe", "--always", "--dirty", "--exclude=*"], options);
  const log = ChildProcess.make("git", [...args, "log", "-1", "--format=%ct"], options);
  const trimmed = (spawned: ChildProcessUtils.Spawn) =>
    spawned.pipe(
      ChildProcessUtils.checkedText("git"),
      Effect.map((text) => text.trim()),
      Effect.scoped,
    );
  const branch = yield* spawner.spawn(branchName).pipe(trimmed);
  const source: BuildSource = {
    branch: branch === "" ? null : branch,
    commit: yield* spawner.spawn(describe).pipe(trimmed),
  };
  const seconds = yield* spawner.spawn(log).pipe(trimmed);
  return { ...source, built: DateTime.makeUnsafe(Number(seconds) * 1000) };
});

import * as ChildProcessUtils from "@loft/utils/ChildProcessUtils";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

/** Runs `vp pack` in that folder. */
export const pack = Effect.fn("pack")(function* (cwd: string, env: Readonly<Record<string, string>> = {}) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const command = ChildProcess.make("vp", ["pack"], { ...ChildProcessUtils.inheritStdio, cwd, env, extendEnv: true });
  yield* spawner.spawn(command).pipe(ChildProcessUtils.checked("vp pack"), Effect.scoped);
});

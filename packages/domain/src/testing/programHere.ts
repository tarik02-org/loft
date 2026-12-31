import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

const isInCi = Config.Boolean("CI").pipe(Config.withDefault(false), Effect.orDie);

/**
 * Whether the tests that need a program run. Without it they are left out on somebody's computer. CI has to have it: there
 * the whole file fails, as nobody would see what was left out.
 */
export const hasOrFails = Effect.fnUntraced(function* (program: string, isHere: boolean) {
  return isHere || !(yield* isInCi)
    ? isHere
    : yield* Effect.die(new Error(`CI has no ${program}, so the tests that need it would be left out`));
});

/** Where a program is, by its name or its path, for tests that need it, as `hasOrFails` has it. */
export const programHere = Effect.fnUntraced(function* (program: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const look = ChildProcess.make("sh", ["-c", 'command -v "$1"', "sh", program], { extendEnv: true });
  const path = (yield* Effect.orDie(spawner.string(look))).trim();
  return (yield* hasOrFails(program, path !== "")) ? path : undefined;
});

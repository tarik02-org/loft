import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { ServiceProblem } from "./ServiceProblem.ts";

/** Runs a tool of the system to its end, which has to be a good one. */
export const makeTool = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  return Effect.fnUntraced(
    function* (name: string, args: ReadonlyArray<string>) {
      const running = yield* spawner.spawn(ChildProcess.make(name, args, { stdin: "ignore" }));
      const said = yield* Stream.mkString(Stream.decodeText(running.all));
      const code = yield* running.exitCode;
      if (code !== 0) {
        return yield* new ServiceProblem({ words: `${[name, ...args].join(" ")} ended with ${code}: ${said.trim()}` });
      }
      return said;
    },
    Effect.scoped,
    Effect.catchTag("PlatformError", ({ message }) => new ServiceProblem({ words: message })),
  );
});
export type Tool = Effect.Success<typeof makeTool>;

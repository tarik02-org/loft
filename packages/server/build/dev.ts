import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

// `pnpm dev`: the server and Vite until either ends. pnpm itself can run both, but does not wait for either on Ctrl-C,
// and a server that stops lets answers come to their end.

const start = Effect.fnUntraced(function* (
  command: string,
  args: ReadonlyArray<string>,
  env: Readonly<Record<string, string>> = {},
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  // Ended with the scope, which waits for it. In one group with this one, so that it hears of each Ctrl-C.
  return yield* spawner.spawn(
    ChildProcess.make(command, args, {
      detached: false,
      env,
      extendEnv: true,
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    }),
  );
});

Effect.gen(function* () {
  const web = yield* start("pnpm", ["dev:web"]);
  // Claude Agent, once `node packages/plugin-build/src/main.ts build plugins/claude` has made its file.
  const along = yield* Config.String("LOFT_PLUGINS_DIR").pipe(Config.withDefault("plugins/claude/dist"));
  const server = yield* start("node", ["--experimental-import-text", "packages/server/src/main.ts"], {
    LOFT_PLUGINS_DIR: along,
  });
  yield* Effect.raceFirst(web.exitCode, server.exitCode);
}).pipe(Effect.scoped, Effect.provide(NodeServices.layer), NodeRuntime.runMain);

import * as ChildProcessUtils from "@loft/utils/ChildProcessUtils";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

// `pnpm dev`: the server and Vite until either ends. pnpm itself can run both, but does not wait for either on Ctrl-C,
// and a server that stops lets answers come to their end.

// Ended with the scope, which waits for them. In one group with this one, so that they hear of each Ctrl-C.
const options = { ...ChildProcessUtils.inheritStdio, detached: false, extendEnv: true, stdin: "inherit" } as const;

Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const web = yield* spawner.spawn(ChildProcess.make("pnpm", ["dev:web"], options));
  // Claude Agent, once `node packages/plugin-build/src/main.ts build plugins/claude` has made its file.
  const along = yield* Config.String("LOFT_PLUGINS_DIR").pipe(Config.withDefault("plugins/claude/dist"));
  const server = yield* spawner.spawn(
    ChildProcess.make("node", ["--experimental-import-text", "packages/server/src/main.ts"], {
      ...options,
      env: { LOFT_PLUGINS_DIR: along },
    }),
  );
  yield* Effect.raceFirst(web.exitCode, server.exitCode);
}).pipe(Effect.scoped, Effect.provide(NodeServices.layer), NodeRuntime.runMain);

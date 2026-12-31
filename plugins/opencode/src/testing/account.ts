import * as NodeServices from "@effect/platform-node/NodeServices";
import { hasOrFails } from "@loft/domain/testing/programHere";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { VERSION } from "../server/builds.ts";
import { endServer } from "../server/scripts.ts";

// An OpenCode on this machine that somebody has set up: the service that it asks is a stand-in for a model.

/** Whether the program is here, in the version that Loft brings. CI has it by `mise.ci.toml`. */
export const hasProgram = await Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  return (yield* spawner.string(ChildProcess.make("opencode", ["--version"]))).includes(VERSION);
}).pipe(
  Effect.orElseSucceed(() => false),
  Effect.flatMap((isHere) => hasOrFails("opencode", isHere)),
  Effect.provide(NodeServices.layer),
  Effect.runPromise,
);

/** The only one that it has, as the account names it. */
export const MODEL = "standin/claude-opus-5-6";

const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

/** Ends the server of an account. */
export const endAccount = Effect.fnUntraced(
  function* (folder: string) {
    const [command = "sh", ...args] = endServer(folder);
    yield* (yield* ChildProcessSpawner.ChildProcessSpawner).exitCode(ChildProcess.make(command, args));
  },
  (effect) => Effect.ignore(effect),
);

/** A folder with an OpenCode, and its program. `url` is where its models are; without it nobody has signed in. */
export const makeAccount = Effect.fnUntraced(function* (url: string | undefined) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "loft-boat-" });
  const [folder, program] = [path.join(root, "account"), path.join(root, "opencode")];
  // It would ask its maker's site which models there are.
  yield* fs.writeFileString(program, '#!/bin/sh\nOPENCODE_DISABLE_MODELS_FETCH=1 exec opencode "$@"\n', {
    mode: 0o755,
  });
  if (url !== undefined) {
    const provider = {
      npm: "@ai-sdk/anthropic",
      name: "The stand-in",
      options: { baseURL: `${url}/v1`, apiKey: "made-up" },
      models: { "claude-opus-5-6": { name: "Opus", reasoning: true, limit: { context: 200_000, output: 8000 } } },
    };
    yield* fs.makeDirectory(path.join(folder, "config", "opencode"), { recursive: true });
    yield* fs.writeFileString(
      path.join(folder, "config", "opencode", "opencode.json"),
      encode({ provider: { standin: provider } }),
    );
  }
  yield* Effect.addFinalizer(() => endAccount(folder));
  return { folder, program };
}, Effect.orDie);

import * as NodeServices from "@effect/platform-node/NodeServices";
import { hasOrFails } from "@loft/domain/testing/programHere";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { VERSION } from "../server/builds.ts";

// An Antigravity on this machine that somebody has set up. No account of Google is used: it has a made-up key, and the
// service that it asks is a stand-in.

/** Whether the program is here, in the version that Loft brings. CI has it by `mise.ci.toml`. */
export const hasProgram = await Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  return (yield* spawner.string(ChildProcess.make("antigravity", ["--version"]))).includes(VERSION);
}).pipe(
  Effect.orElseSucceed(() => false),
  Effect.flatMap((isHere) => hasOrFails("antigravity", isHere)),
  Effect.provide(NodeServices.layer),
  Effect.runPromise,
);

export const MODEL = "gemini-4-neon";

/** A folder with an Antigravity, and its program. `url` is where its models are; without it nobody has signed in. */
export const makeAccount = Effect.fnUntraced(function* (url: string | undefined) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "loft-boat-" });
  const [folder, program] = [path.join(root, "account"), path.join(root, "antigravity")];
  const key = url === undefined ? "" : `GEMINI_API_KEY=made-up GOOGLE_GEMINI_BASE_URL='${url}' `;
  yield* fs.writeFileString(program, `#!/bin/sh\n${key}exec antigravity "$@"\n`, { mode: 0o755 });
  if (url !== undefined) {
    const own = path.join(folder, "home", ".gemini", "antigravity-cli");
    yield* fs.makeDirectory(own, { recursive: true });
    yield* fs.writeFileString(path.join(own, "settings.json"), '{ "modelProvider": "gemini" }');
  }
  return { folder, program };
}, Effect.orDie);

/* oxlint-disable effecttsgo/process-env -- it takes the environment away from a script */
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { QuickJS } from "quickjs-wasi";

import { INSTALLED } from "./sandbox/installed.ts";

// The thread of one script. The package's own worker does the work, and has no place to say what else the sandbox is to
// have, so it is given here to the QuickJS that both share: this thread is thrown away with the script.

// Where keys may be. This is a copy, and that of the server stays.
for (const name of Object.keys(process.env)) {
  delete process.env[name];
}

const extensions = await Effect.gen(function* () {
  const files = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* Effect.forEach(["url", "encoding", "structured-clone"], (name) =>
    path.fromFileUrl(new URL(import.meta.resolve(`quickjs-wasi/${name}.so`))).pipe(
      Effect.flatMap((file) => files.readFile(file)),
      Effect.map((bytes) => ({ name, wasm: new Uint8Array(bytes) })),
    ),
  );
}).pipe(Effect.provide(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer)), Effect.runPromise);
const create = QuickJS.create.bind(QuickJS);
QuickJS.create = (options) =>
  Effect.promise(() => create({ ...(options instanceof Uint8Array ? { wasm: options } : options), extensions })).pipe(
    Effect.tap((vm) => Effect.sync(() => vm.evalCode(INSTALLED).dispose())),
    Effect.runPromise,
  );

await import("@earendil-works/pi-codemode/worker");

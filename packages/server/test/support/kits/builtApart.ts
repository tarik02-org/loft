import * as NodeServices from "@effect/platform-node/NodeServices";
import { FILES } from "@loft/domain/PluginBuild";
import { makeLoader } from "@loft/plugin/host/loadBuild";
import { buildPlugin } from "@loft/plugin-build/buildPlugin";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { filesIn } from "../../../src/plugins/filesIn.ts";

/** Builds the example apart, after some words of its code were changed. */
export const built = (version: string, change: (code: string) => string = (code) => code) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const here = (place: string) => path.fromFileUrl(new URL(place, import.meta.url));
    const folder = yield* fs.makeTempDirectoryScoped();
    yield* fs.copy(yield* here("../../../../plugin-build/example"), folder, { overwrite: true });
    // What it brings along beside Loft is looked for from where it is.
    yield* fs.symlink(yield* here("../../../../plugin-build/node_modules"), path.join(folder, "node_modules"));
    yield* fs.writeFileString(path.join(folder, "package.json"), `{ "type": "module", "version": "${version}" }`);
    const code = path.join(folder, "src/server/plugin.ts");
    yield* fs.writeFileString(code, change(yield* fs.readFileString(code)));
    return yield* buildPlugin(folder, yield* here("../../../node_modules"));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

/** One of Loft's own as the bundle has it: built into a file, and loaded from that beside all others. */
export const fromItsFile = Effect.fnUntraced(function* (name: string) {
  const path = yield* Path.Path;
  const here = (place: string) => path.fromFileUrl(new URL(place, import.meta.url));
  const modules = yield* here("../../../node_modules");
  const { file } = yield* buildPlugin(yield* here(`../../../../../plugins/${name}`), modules);
  const load = yield* makeLoader(modules);
  return yield* load(name, yield* Effect.fromNullishOr((yield* filesIn(file)).get(FILES.server)));
});

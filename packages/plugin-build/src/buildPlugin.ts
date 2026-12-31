import * as ErrorText from "@loft/utils/ErrorText";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { createBuilder, loadConfigFromFile } from "vite-plus";
import type { InlineConfig } from "vite-plus";

import { BUILT } from "./builtFiles.ts";
import { neededWith } from "./builtImports.ts";
import { NotBuilt } from "./NotBuilt.ts";
import { packPlugin } from "./packPlugin.ts";
import { apiOf, loft } from "./vite.ts";

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new NotBuilt({ detail: ErrorText.of(cause), cause }) });

/** Vite with the config that is in the folder of a plugin, and without one with `loft()` alone. */
const builderFor = Effect.fnUntraced(function* (folder: string, build: NonNullable<InlineConfig["build"]>) {
  const own = yield* attempt(() =>
    loadConfigFromFile({ command: "build", mode: "production" }, undefined, folder, "error"),
  );
  return yield* attempt(() =>
    createBuilder({
      root: folder,
      logLevel: "error",
      build,
      ...(own === null ? { configFile: false, plugins: [loft()] } : { configFile: own.path }),
    }),
  );
});

/** Builds a plugin into a folder, as `BUILT` says. Answers with the packages whose code is built in. */
export const buildInto = Effect.fn("buildInto")(function* (folder: string, out: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // A half that the plugin had before, and has no more.
  yield* Effect.forEach(Object.values(BUILT), (name) =>
    fs.remove(path.join(out, name), { recursive: true, force: true }),
  );
  const builder = yield* builderFor(folder, { outDir: out });
  yield* attempt(() => builder.buildApp());
  return apiOf(builder.config.plugins)?.packages() ?? [];
});

/** Builds a plugin and packs it, and leaves nothing beside it. */
export const buildPlugin = Effect.fn("buildPlugin")(function* (folder: string, modules: string, as?: string) {
  const fs = yield* FileSystem.FileSystem;
  const built = yield* fs.makeTempDirectoryScoped({ prefix: "loft-plugin-" });
  const packages = yield* buildInto(folder, built);
  return { ...(yield* packPlugin({ folder, built }, modules, as)), packages };
}, Effect.scoped);

/** The half of a plugin in the app alone, as the page gets it. */
export interface WebHalf {
  /** What it cannot do without: the one to begin with is the first. */
  readonly first: ReadonlyArray<string>;
  /** By their names, which have a hash of what is in them. */
  readonly files: ReadonlyMap<string, string | Uint8Array>;
}
export const buildWebHalf = Effect.fn("buildWebHalf")(function* (folder: string) {
  const builder = yield* builderFor(folder, { write: false });
  const { client } = builder.environments;
  const made = client === undefined ? [] : yield* attempt(() => builder.build(client));
  const output = [made].flat().flatMap((one) => ("output" in one ? one.output : []));
  const files = new Map(output.map((one) => [one.fileName, one.type === "chunk" ? one.code : one.source]));
  const entry = output.find((one) => one.type === "chunk" && one.isEntry);
  if (entry === undefined) {
    return yield* new NotBuilt({ detail: `${folder} has no half in the app` });
  }
  const half: WebHalf = { first: yield* neededWith(entry.fileName, files), files };
  return { ...half, packages: apiOf(builder.config.plugins)?.packages() ?? [] };
});

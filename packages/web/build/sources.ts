import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type { Plugin } from "vite-plus";

const SOURCES = "virtual:plugin-sources";

const decodeAbout = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({ loft: Schema.optionalKey(Schema.Struct({ releases: Schema.optionalKey(Schema.String) })) }),
  ),
);

/** Loft's own plugins that have a half in the app, by their folders. */
export const own = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const all = yield* path.fromFileUrl(new URL("../../../plugins", import.meta.url));
  const found = yield* Effect.forEach(
    (yield* fs.readDirectory(all)).toSorted(),
    Effect.fnUntraced(function* (id) {
      const folder = path.join(all, id);
      // What another branch had here leaves its `node_modules` behind.
      if (!(yield* fs.exists(path.join(folder, "package.json")))) {
        return [];
      }
      const { loft } = yield* decodeAbout(yield* fs.readFileString(path.join(folder, "package.json")));
      const entries = yield* Effect.filter(
        ["plugin.tsx", "plugin.ts"].map((name) => path.join(folder, "src/web", name)),
        (entry) => fs.exists(entry),
      );
      // One with releases of its own only comes along, and is added as a file.
      return loft?.releases === undefined ? entries.map((entry) => ({ id, folder, entry })) : [];
    }),
  );
  return found.flat();
});

/** The halves of these as they are in a checkout, for a page that is not built: `pnpm dev`, and tests. */
export const sources = (): Plugin => {
  let isBuild = false;
  return {
    name: "loft:plugin-sources",
    configResolved: ({ command }) => {
      isBuild = command === "build";
    },
    resolveId: (id) => (id === SOURCES ? `\0${SOURCES}` : null),
    load: (id) =>
      id === `\0${SOURCES}`
        ? own.pipe(
            Effect.map((all) => (isBuild ? [] : all).map((one) => `"${one.id}": () => import("${one.entry}")`)),
            Effect.map((all) => `export const sources = { ${all.join(", ")} };`),
            Effect.provide(NodeServices.layer),
            Effect.runPromise,
          )
        : null,
  };
};

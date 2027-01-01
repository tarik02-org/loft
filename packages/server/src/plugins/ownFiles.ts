import { FILES } from "@loft/domain/PluginBuild";
import { isPlugin } from "@loft/plugin/host/isPlugin";
import { makeLoader } from "@loft/plugin/host/loadBuild";
import type { ServerPlugin } from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { ServerUrl } from "../site/serverUrl.ts";
import { filesIn } from "./filesIn.ts";
import { sharedModules } from "./sharedModules.ts";

const decodeAbout = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({ loft: Schema.optionalKey(Schema.Struct({ releases: Schema.optionalKey(Schema.String) })) }),
  ),
);

/**
 * The server's halves of the plugins that come with Loft and are a file each. The bundle has them beside its code. In a
 * checkout they are taken from their folders as they are, so nothing has to be built before.
 */
export const ownFiles = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const baseUrl = (yield* ServerUrl) ?? import.meta.url;
  const [inBundle = "", inSources = ""] = yield* Effect.forEach(["./plugins", "../../../../plugins"], (place) =>
    path.fromFileUrl(new URL(place, baseUrl)),
  );
  if (yield* fs.exists(inBundle)) {
    const load = yield* makeLoader(yield* sharedModules);
    return yield* Effect.forEach(
      (yield* fs.readDirectory(inBundle)).toSorted(),
      Effect.fnUntraced(function* (name) {
        const files = yield* filesIn(yield* fs.readFile(path.join(inBundle, name)));
        return yield* load(name, yield* Effect.fromNullishOr(files.get(FILES.server)));
      }),
      { concurrency: "unbounded" },
    );
  }
  const found = yield* Effect.forEach(
    (yield* fs.readDirectory(inSources)).toSorted(),
    Effect.fnUntraced(function* (name) {
      const folder = path.join(inSources, name);
      // What another branch had here leaves its `node_modules` behind.
      if (!(yield* fs.exists(path.join(folder, "package.json")))) {
        return [];
      }
      const { loft } = yield* decodeAbout(yield* fs.readFileString(path.join(folder, "package.json")));
      // One with releases of its own only comes along, and waits for a person: `along.ts`.
      if (loft?.releases !== undefined) {
        return [];
      }
      const { href } = yield* path.toFileUrl(path.join(folder, "src/server/plugin.ts"));
      const loaded: unknown = yield* Effect.promise(() => import(href));
      const plugin = Predicate.hasProperty(loaded, "default") ? loaded.default : undefined;
      return isPlugin(plugin) ? [plugin] : [];
    }),
    { concurrency: "unbounded" },
  );
  const own: ReadonlyArray<ServerPlugin> = found.flat();
  return own;
}).pipe(Effect.orDie);

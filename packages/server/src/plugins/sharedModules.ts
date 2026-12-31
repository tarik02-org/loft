import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

/**
 * Where the modules are that plugins share with Loft. In the bundle there is an entry for each. From the sources, the
 * packages are there.
 */
export const sharedModules = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const [inBundle = "", inSources = ""] = yield* Effect.forEach(["./shared", "../../node_modules"], (place) =>
    path.fromFileUrl(new URL(place, import.meta.url)),
  );
  return (yield* fs.exists(inBundle)) ? inBundle : inSources;
}).pipe(Effect.orDie);

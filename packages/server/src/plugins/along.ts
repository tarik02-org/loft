import type { PluginId } from "@loft/domain/Plugin";
import type { PluginManifest } from "@loft/domain/PluginBuild";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import type { makePluginBuilds } from "./builds.ts";
import { isNewer } from "../site/isNewer.ts";

const NONE: ReadonlyArray<string> = [];

/**
 * The plugins that come along with this Loft as files, in `LOFT_PLUGINS_DIR`. Each is there to be turned on, and until
 * somebody does, nothing of it is kept or run.
 */
export const makeAlong = Effect.fn("makeAlong")(function* (
  builds: Pick<Effect.Success<ReturnType<typeof makePluginBuilds>>, "read">,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = yield* Effect.orDie(Config.option(Config.String("LOFT_PLUGINS_DIR")));
  const names = Option.isNone(folder) ? NONE : yield* Effect.orElseSucceed(fs.readDirectory(folder.value), () => NONE);
  const found = new Map<PluginId, { readonly manifest: PluginManifest; readonly place: string }>();
  for (const name of names.filter((one) => one.endsWith(".loft"))) {
    const place = path.join(
      Option.getOrElse(folder, () => ""),
      name,
    );
    yield* Effect.flatMap(fs.readFile(place), builds.read).pipe(
      Effect.tap(({ manifest }) =>
        Effect.sync(() => {
          const other = found.get(manifest.id);
          if (other === undefined || isNewer(manifest.version, other.manifest.version)) {
            found.set(manifest.id, { manifest, place });
          }
        }),
      ),
      Effect.catchTag(["PlatformError", "Rejected"], (error) =>
        Effect.logWarning("A plugin that came along cannot be added", { plugin: name, error }),
      ),
    );
  }
  return {
    all: [...found.values()].map(({ manifest }) => manifest),
    /** Its file, if it comes along. */
    fileOf: (id: PluginId) => {
      const one = found.get(id);
      return one === undefined ? Effect.undefined : Effect.orDie(fs.readFile(one.place));
    },
  };
});

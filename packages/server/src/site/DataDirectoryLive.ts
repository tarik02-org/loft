import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { DataDirectory } from "./DataDirectory.ts";

/** At `LOFT_DATA_DIR`, and made if it is not there. */
export const DataDirectoryLive = Layer.effect(
  DataDirectory,
  Effect.gen(function* () {
    const path = (yield* Path.Path).resolve(yield* Config.String("LOFT_DATA_DIR").pipe(Config.withDefault(".data")));
    yield* (yield* FileSystem.FileSystem).makeDirectory(path, { recursive: true });
    return { path };
  }),
);

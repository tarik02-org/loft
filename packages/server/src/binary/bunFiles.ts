import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { DataDirectory } from "../site/DataDirectory.ts";
import { ServerUrl } from "../site/serverUrl.ts";
import { About } from "./About.ts";
import { unpacked } from "./unpacked.ts";

const decodeAbout = Schema.decodeEffect(About);

export const bunFiles = Layer.unwrap(
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    const dir = path.dirname(yield* path.fromFileUrl(new URL(import.meta.url)));
    if (!(yield* fs.exists(path.join(dir, "bundle.zip")))) {
      return Layer.empty;
    }
    const about = yield* decodeAbout(yield* fs.readFileString(path.join(dir, "about.json")));
    const folder = yield* unpacked({
      id: about.id,
      archive: yield* fs.readFile(path.join(dir, "bundle.zip")),
      programs: path.join((yield* DataDirectory).path, "program"),
      pid: process.pid,
    });
    const config = ConfigProvider.fromUnknown({
      LOFT_VERSION: about.version,
      LOFT_WEB_DIR: path.join(folder, "web"),
      LOFT_LINK_DIR: path.join(folder, "link"),
      LOFT_PLUGINS_DIR: path.join(folder, "plugins"),
    });
    return Layer.merge(
      Layer.succeed(ServerUrl, yield* path.toFileUrl(path.join(folder, "server/server.mjs"))),
      ConfigProvider.layer(ConfigProvider.orElse(yield* ConfigProvider.ConfigProvider, config)),
    );
  }),
);

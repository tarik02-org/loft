import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { joined, NOTICES_FILE } from "@loft/domain/Licenses";
import { decodeNotices, encodeNotices, notedIn } from "@loft/plugin-build/notices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

// Puts together the terms of all that is in the package, as the server has them for its bundle. Electron brings those of
// Chromium itself, as a file beside it.

/** What `vite.config.ts` has noted of the packages in each part. */
const NOTED = ["pages/licenses-pages", "shell/licenses-shell", "shell/licenses-app", "shell/licenses-page"];
/** Of what was copied into the repository, only this is here. */
const COPIED = "coss ui";

const notices = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const desktop = yield* path.fromFileUrl(new URL("..", import.meta.url));
  const read = (file: string) => Effect.flatMap(fs.readFileString(path.join(desktop, file)), decodeNotices);
  const noted = yield* Effect.forEach(NOTED, (name) =>
    Effect.tap(read(`dist/${name}`), fs.remove(path.join(desktop, "dist", name))),
  );
  const all = joined([
    ...noted.flat(),
    ...(yield* read(`../../${NOTICES_FILE}`)).filter(({ name }) => name === COPIED),
    // The program `loft` that `electron-builder.yml` takes along.
    ...(yield* read(`../../crates/cli/${NOTICES_FILE}`)),
    yield* notedIn(yield* fs.realPath(path.join(desktop, "node_modules/electron"))),
  ]);
  yield* fs.writeFileString(path.join(desktop, "dist", NOTICES_FILE), encodeNotices(all));
});

notices.pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);

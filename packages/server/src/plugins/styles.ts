import { PluginStyles, STYLES_FILE } from "@loft/domain/PluginBuild";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { compile } from "tailwindcss";

import { OwnApp } from "../updates/OwnApp.ts";

const decodeStyles = Schema.decodeEffect(PluginStyles);

/**
 * Makes one sheet of the classes of the app and of plugins that were built apart. Which of two classes counts is decided
 * by their order, so a sheet for each plugin would break the others. The app that is built has what it takes
 * (`packages/web/build/plugins.ts`); without that there is none.
 */
export const makeStyles = Effect.fn("makeStyles")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const inTurn = yield* Semaphore.make(1);
  const { root } = yield* OwnApp;
  const compilerOf = Effect.fnUntraced(
    function* (folder: string | undefined) {
      if (folder === undefined) {
        return undefined;
      }
      const text = yield* fs.readFileString(path.join(folder, STYLES_FILE));
      const { css, classes } = yield* decodeStyles(text);
      return { made: yield* Effect.tryPromise(() => compile(css)), classes };
    },
    Effect.catchTag(["PlatformError", "SchemaError", "UnknownError"], (error) =>
      Effect.as(Effect.logError("Plugins have no styles", { error }), undefined),
    ),
  );
  /** Of the app that is shown, as that may become another one. */
  let compiler:
    | { readonly of: string | undefined; readonly one: Effect.Success<ReturnType<typeof compilerOf>> }
    | undefined;
  return (classes: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const folder = root();
      if (compiler?.of !== folder) {
        compiler = { of: folder, one: yield* compilerOf(folder) };
      }
      const one = compiler?.one;
      // It knows what it was asked for before, and only adds to that.
      return one?.made.build([...one.classes, ...classes]) ?? "";
    }).pipe(Semaphore.withPermits(inTurn, 1));
});

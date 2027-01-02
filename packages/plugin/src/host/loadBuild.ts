import { FILES } from "@loft/domain/PluginBuild";
import { isPlugin } from "./isPlugin.ts";
import * as ErrorText from "@loft/utils/ErrorText";
import { linkFolder } from "@loft/utils/linkFolder";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

/** The code of a build did not come to a plugin. */
export class NotLoaded extends Schema.TaggedError<NotLoaded>()("NotLoaded", {
  detail: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

/**
 * Loads plugins that were built apart. `modules` is a folder with those that they share with Loft, laid out as
 * `node_modules`. It is linked beside what they are unpacked to, so Node finds them there as always, and nobody has two.
 * What was loaded stays in memory until this process ends.
 */
export const makeLoader = Effect.fn("makeLoader")(function* (modules: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const scope = yield* Effect.scope;
  const services = yield* Effect.context<FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner>();
  let made: string | undefined;
  /** At the first plugin: a disk that is full keeps nobody else from starting. */
  const makeFolder = Effect.fn("makeFolder")(function* () {
    const folder = yield* Scope.provide(fs.makeTempDirectoryScoped({ prefix: "loft-plugins-" }), scope);
    yield* linkFolder(modules, path.join(folder, "node_modules")).pipe(Effect.provideContext(services));
    made = folder;
    return folder;
  });

  /**
   * Loads the server's half. `build` names it: the same is loaded once. A `PlatformError` is of this machine, and says
   * nothing of the build.
   */
  return Effect.fn("loadBuild")(function* (build: string, server: Uint8Array) {
    const at = path.join(made ?? (yield* makeFolder()), build);
    yield* fs.makeDirectory(at, { recursive: true });
    const file = path.join(at, FILES.server);
    yield* fs.writeFile(file, server);
    const address = yield* Effect.orDie(path.toFileUrl(file));
    const loaded: unknown = yield* Effect.tryPromise({
      try: () => import(address.href),
      catch: (cause) => new NotLoaded({ detail: ErrorText.of(cause), cause }),
    });
    const plugin = Predicate.hasProperty(loaded, "default") ? loaded.default : undefined;
    return isPlugin(plugin)
      ? plugin
      : yield* new NotLoaded({ detail: `${FILES.server} has no whole plugin as its default export` });
  });
});

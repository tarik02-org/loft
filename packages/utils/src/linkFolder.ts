import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ChildProcessUtils from "./ChildProcessUtils.ts";

/**
 * Makes a link to a folder, by its full path. On Windows it is a junction: only administrators make the other kind there,
 * and nothing but its shell makes this one.
 */
export const linkFolder = Effect.fn("linkFolder")(function* (folder: string, link: string) {
  if (process.platform !== "win32") {
    return yield* (yield* FileSystem.FileSystem).symlink(folder, link);
  }
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const junction = ChildProcess.make("cmd", ["/d", "/c", "mklink", "/J", link, folder], {
    stdout: "ignore",
    stderr: "ignore",
  });
  yield* spawner.spawn(junction).pipe(
    ChildProcessUtils.checked(junction.command),
    Effect.scoped,
    Effect.catchTag("ProgramFailed", () => Effect.die(new Error(`Windows did not link ${link} to ${folder}`))),
  );
});

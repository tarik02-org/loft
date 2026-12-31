import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

/** Where the installer of Git for Windows puts it: for all users, or for one. */
const PLACES = [
  { variable: "ProgramFiles", within: ["Git", "bin"] },
  { variable: "LOCALAPPDATA", within: ["Programs", "Git", "bin"] },
] as const;

/**
 * The folders with the Bash of Git for Windows. Commands of agents run in `bash`, which is looked for in `PATH`, and the
 * installer puts only `git` there, unless somebody chooses otherwise. They have to stand before all others there, as the
 * `bash.exe` of Windows itself leads into WSL.
 */
export const gitBashFolders = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const found = yield* Effect.forEach(PLACES, ({ variable, within }) =>
    Effect.map(Config.option(Config.String(variable)), (root) =>
      Option.match(root, { onNone: () => [], onSome: (folder) => [path.join(folder, ...within)] }),
    ),
  );
  return yield* Effect.filter(found.flat(), (folder) =>
    Effect.orElseSucceed(fs.exists(path.join(folder, "bash.exe")), () => false),
  );
});

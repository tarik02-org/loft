import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { FOLDER, isRunning, ownPid, projectOf } from "./processes.ts";

/** Exactly as they are made: others in there have names that begin the same. */
const OWN = new RegExp(`^${FOLDER}(?<pid>\\d+)-[A-Za-z0-9]{6}$`);
/** What the SDK calls the folders that it writes a session to before the program reads it. */
const RESUMED = "claude-resume-";
const PROJECT = new RegExp(`^${projectOf("(?<pid>\\d+)")}$`);

const pidIn = (name: string, pattern: RegExp) => pattern.exec(name)?.groups?.["pid"];
/** A server that starts has the ID of its process from now on, so what has the same ID is of an earlier one. */
const isLeft = (pid: string | undefined) => pid !== undefined && (Number(pid) === ownPid || !isRunning(Number(pid)));

/** Deletes the folders of programs whose server was killed. They have what was said in them. */
export const sweep = Effect.fn("sweep")(
  function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    // Where the system has temporary files is known from making one.
    const parent = yield* Effect.scoped(Effect.map(fs.makeTempDirectoryScoped({ prefix: "loft-" }), path.dirname));
    const listed = (folder: string) =>
      fs.readDirectory(folder).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    for (const name of yield* listed(parent)) {
      const folder = path.join(parent, name);
      const projects = name.startsWith(RESUMED) ? yield* listed(path.join(folder, "projects")) : [];
      const isOfNobody =
        isLeft(pidIn(name, OWN)) || (projects.length > 0 && projects.every((one) => isLeft(pidIn(one, PROJECT))));
      if (isOfNobody) {
        yield* Effect.ignore(fs.remove(folder, { recursive: true }), { log: "Warn", message: "A folder was left" });
      }
    }
  },
  Effect.ignore({ log: "Warn", message: "What programs left was not looked for" }),
);

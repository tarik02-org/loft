import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Digest from "effect/crypto/Digest";

import { FAILED, VERSIONS } from "../site/launching.ts";
import type { System } from "../site/ownComputer.ts";
import { serviceFolder } from "../site/ownComputer.ts";
import { unchanged } from "./unchanged.ts";

/** Only the person, on systems that know such a thing. On Windows their own folder is closed to others already. */
const OWN_ALONE = 0o700;

const homeFolder = Config.String("HOME").pipe(Config.orElse(() => Config.String("USERPROFILE")));

/** Where each system wants the data of a program that one person has. */
const usualRoot = Effect.fnUntraced(function* (system: System, home: string) {
  const { join, isAbsolute } = yield* Path.Path;
  switch (system) {
    case "macos":
      return join(home, "Library", "Application Support", "Loft Server");
    case "windows":
      return join(yield* Config.String("LOCALAPPDATA"), "Loft Server");
    case "linux": {
      const said = Option.filter(yield* Config.option(Config.String("XDG_DATA_HOME")), (one) => isAbsolute(one));
      return join(
        Option.getOrElse(said, () => join(home, ".local", "share")),
        "loft-server",
      );
    }
  }
});

/** The files of a server that somebody has on their own computer, apart from the app that has brought it. */
export const makePlace = Effect.fn("makePlace")(function* (system: System) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const digest = yield* Digest.Digest;
  const home = yield* homeFolder;
  const usual = yield* usualRoot(system, home);
  const root = path.resolve(Option.getOrElse(yield* serviceFolder, () => usual));
  const id = (yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(root))).slice(0, 8);
  const bin = path.join(root, "bin");
  const next = path.join(bin, "next");
  const program = system === "windows" ? "loft.exe" : "loft";
  return {
    system,
    home,
    root,
    /** What the service is called beside others: nothing for the usual folder. Another folder is another Loft. */
    suffix: root === usual ? "" : `-${id}`,
    bin,
    program: path.join(bin, program),
    /** Of the program that is there. */
    about: path.join(bin, "about.json"),
    /** What takes the place of the program once its version has lasted. */
    next,
    nextProgram: path.join(next, program),
    nextAbout: path.join(next, "about.json"),
    /** Where a version is unpacked that the launcher is to take. */
    coming: path.join(root, "coming"),
    data: path.join(root, "data"),
    /** What is being deleted of it. A new Loft never takes this for its own, should a part of it stay. */
    deleting: path.join(root, ".loft-deleting"),
    failed: path.join(root, "data", VERSIONS, FAILED),
    logs: path.join(root, "logs"),
    log: path.join(root, "logs", "server.log"),
    config: path.join(root, "service.json"),
    /** The configuration after removal, so that the person can still delete their data later. */
    retained: path.join(root, ".loft-removed.json"),
    /** Where the launcher answers. Windows has a name for all of its users there. */
    control: system === "windows" ? `\\\\.\\pipe\\loft-server-${id}` : path.join(root, "control"),
    make: Effect.gen(function* () {
      yield* fs.makeDirectory(root, { recursive: true, mode: OWN_ALONE });
      // It may be there from before, with other rights.
      yield* system === "windows" ? Effect.void : fs.chmod(root, OWN_ALONE);
      for (const folder of [bin, path.join(root, "data"), path.join(root, "logs")]) {
        yield* fs.makeDirectory(folder, { recursive: true, mode: OWN_ALONE });
      }
    }).pipe(unchanged(`the folder ${root}`)),
  };
});
export type Place = Effect.Success<ReturnType<typeof makePlace>>;

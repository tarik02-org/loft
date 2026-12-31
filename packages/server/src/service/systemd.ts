import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import type { Place } from "./place.ts";
import { ServiceManager } from "./ServiceManager.ts";
import { checked } from "./ServiceProblem.ts";
import { unchanged } from "./unchanged.ts";

/** As systemd wants a word that may have spaces, and with `%` as itself. */
const quoted = (text: string) => `"${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%")}"`;

/**
 * Of a stop, only the launcher is told, which waits for its servers; what agents have started goes on. systemd takes no
 * quotation marks in the path of a program, but any letters in an argument, so `env` gets it.
 */
export const unitOf = ({ program, root }: Pick<Place, "program" | "root">): string =>
  `[Unit]
Description=Loft

[Service]
ExecStart=/usr/bin/env ${quoted(program).replaceAll("$", "$$$$")} service run
Environment=${quoted(`LOFT_SERVICE_DIR=${root}`)}
Restart=always
RestartSec=5
KillMode=process
TimeoutStopSec=90

[Install]
WantedBy=default.target
`;

export const makeSystemd = Effect.fn("makeSystemd")(function* (place: Place) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const systemctl = (...args: ReadonlyArray<string>) =>
    checked(
      `systemctl --user ${args.join(" ")}`,
      spawner.spawn(ChildProcess.make("systemctl", ["--user", ...args], { stdin: "ignore" })),
    );
  const said = Option.filter(yield* Config.option(Config.String("XDG_CONFIG_HOME")), (one) => path.isAbsolute(one));
  const folder = path.join(
    Option.getOrElse(said, () => path.join(place.home, ".config")),
    "systemd/user",
  );
  const unit = `loft-server${place.suffix}.service`;
  const file = path.join(folder, unit);
  const unwritten = unchanged(file);
  return ServiceManager.of({
    put: Effect.gen(function* () {
      const before = yield* Effect.option(fs.readFileString(file));
      const text = unitOf(place);
      const isOther = Option.isNone(before) || before.value !== text;
      if (isOther) {
        yield* fs.makeDirectory(folder, { recursive: true });
        yield* fs.writeFileString(file, text);
      }
      // Also if nothing has changed: the last time it may have come to its end before this.
      yield* systemctl("daemon-reload");
      return isOther;
    }).pipe(unwritten),
    start: Effect.asVoid(systemctl("enable", "--now", unit)),
    halt: Effect.as(Effect.andThen(systemctl("disable", unit), systemctl("stop", "--no-block", unit)), true),
    remove: Effect.andThen(fs.remove(file, { force: true }), systemctl("daemon-reload")).pipe(Effect.asVoid, unwritten),
  });
});

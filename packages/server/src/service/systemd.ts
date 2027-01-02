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
  const said = Option.filter(yield* Config.option(Config.String("XDG_CONFIG_HOME")), (one) => path.isAbsolute(one));
  const folder = path.join(
    Option.getOrElse(said, () => path.join(place.home, ".config")),
    "systemd/user",
  );
  const unit = `loft-server${place.suffix}.service`;
  const file = path.join(folder, unit);
  const options = { stdin: "ignore" } as const;
  const reload = ChildProcess.make("systemctl", ["--user", "daemon-reload"], options);
  const reloadUnits = spawner.spawn(reload).pipe(checked("systemctl", reload));
  const enable = ChildProcess.make("systemctl", ["--user", "enable", "--now", unit], options);
  const disable = ChildProcess.make("systemctl", ["--user", "disable", unit], options);
  const stop = ChildProcess.make("systemctl", ["--user", "stop", "--no-block", unit], options);
  const unwritten = unchanged(file);

  const put = Effect.gen(function* () {
    const before = yield* Effect.option(fs.readFileString(file));
    const text = unitOf(place);
    const isOther = Option.isNone(before) || before.value !== text;
    if (isOther) {
      yield* fs.makeDirectory(folder, { recursive: true });
      yield* fs.writeFileString(file, text);
    }
    // Also if nothing has changed: the last time it may have come to its end before this.
    yield* reloadUnits;
    return isOther;
  }).pipe(unwritten);

  const start = spawner.spawn(enable).pipe(checked("systemctl", enable), Effect.asVoid);

  const halt = Effect.gen(function* () {
    yield* spawner.spawn(disable).pipe(checked("systemctl", disable));
    yield* spawner.spawn(stop).pipe(checked("systemctl", stop));
    return true;
  });

  const remove = Effect.andThen(fs.remove(file, { force: true }), reloadUnits).pipe(Effect.asVoid, unwritten);

  return ServiceManager.of({ put, start, halt, remove });
});

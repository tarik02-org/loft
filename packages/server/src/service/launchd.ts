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
import { plain } from "./xml.ts";

const LAUNCHCTL = "/bin/launchctl";

/**
 * Without a type macOS holds a service back, and what agents run in it with that. What they have started goes on without
 * the launcher.
 */
export const agentOf = (label: string, { program, root }: Pick<Place, "program" | "root">): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${plain(label)}</string>
  <key>ProgramArguments</key>
  <array><string>${plain(program)}</string><string>service</string><string>run</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>LOFT_SERVICE_DIR</key><string>${plain(root)}</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>AbandonProcessGroup</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>ExitTimeOut</key><integer>90</integer>
  <key>ProcessType</key><string>Interactive</string>
</dict>
</plist>
`;

export const makeLaunchd = Effect.fn("makeLaunchd")(function* (place: Place, uid: number) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const label = `loft.server${place.suffix}`;
  const folder = path.join(place.home, "Library/LaunchAgents");
  const file = path.join(folder, `${label}.plist`);
  const user = `gui/${uid}`;
  const own = `${user}/${label}`;
  const launchctl = (...args: ReadonlyArray<string>) =>
    checked(`launchctl ${args.join(" ")}`, spawner.spawn(ChildProcess.make(LAUNCHCTL, args, { stdin: "ignore" })));
  const isLoaded = Effect.isSuccess(launchctl("print", own));
  const unwritten = unchanged(file);
  return ServiceManager.of({
    put: Effect.gen(function* () {
      const before = yield* Effect.option(fs.readFileString(file));
      const text = agentOf(label, place);
      if (Option.isSome(before) && before.value === text) {
        return false;
      }
      yield* fs.makeDirectory(folder, { recursive: true });
      yield* fs.writeFileString(file, text);
      return true;
    }).pipe(unwritten),
    start: Effect.gen(function* () {
      yield* launchctl("enable", own);
      yield* (yield* isLoaded) ? launchctl("kickstart", own) : launchctl("bootstrap", user, file);
    }),
    halt: Effect.gen(function* () {
      yield* launchctl("disable", own);
      if (yield* isLoaded) {
        // It says that this is still going on, for as long as the server takes to end.
        yield* Effect.ignore(launchctl("bootout", own));
      }
      return true;
    }),
    remove: Effect.gen(function* () {
      yield* fs.remove(file, { force: true });
      // Else another one of this name would never start.
      yield* launchctl("enable", own);
    }).pipe(unwritten),
  });
});

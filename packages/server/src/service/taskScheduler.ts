import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import type { Place } from "./place.ts";
import { ServiceManager } from "./ServiceManager.ts";
import { checked, ServiceProblem } from "./ServiceProblem.ts";
import { unchanged } from "./unchanged.ts";
import { plain } from "./xml.ts";

/**
 * As Loft Link has it. `conhost --headless` has a program run without a window. The task begins it when its user signs in,
 * and looks each minute whether it is there, as Windows starts none again that has ended.
 */
export const taskOf = (user: string, { program, root }: Pick<Place, "program" | "root">): string => {
  const line = `--headless cmd.exe /d /s /c "set "LOFT_SERVICE_DIR=${root}"&& "${program}" service run"`;
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Loft</Description></RegistrationInfo>
  <Triggers>
    <LogonTrigger><UserId>${plain(user)}</UserId><Repetition><Interval>PT1M</Interval></Repetition></LogonTrigger>
    <RegistrationTrigger><Repetition><Interval>PT1M</Interval></Repetition></RegistrationTrigger>
  </Triggers>
  <Principals><Principal id="Author"><UserId>${plain(user)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>5</Priority>
  </Settings>
  <Actions Context="Author"><Exec><Command>conhost.exe</Command><Arguments>${plain(line)}</Arguments></Exec></Actions>
</Task>
`;
};

/** The number of a user in what `whoami /user` says of them. */
export const sidIn = (said: string): string | undefined => /"(?<sid>S-1-\d+(?:-\d+)+)"\s*$/.exec(said)?.groups?.["sid"];

/** It reads no other form of letters. */
const utf16 = (text: string): Uint8Array => {
  const bytes = new Uint8Array(2 + text.length * 2);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 0xfeff, true);
  for (let at = 0; at < text.length; at += 1) {
    view.setUint16(2 + at * 2, text.charCodeAt(at), true);
  }
  return bytes;
};

export const makeTaskScheduler = Effect.fn("makeTaskScheduler")(function* (place: Place) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  // Not one of that name that is somewhere in `PATH`.
  const windows = yield* Config.String("SystemRoot").pipe(Config.withDefault("C:\\Windows"));
  // Not by the variables with their name: over SSH they have another domain, by which Windows knows nobody.
  const whoami = ChildProcess.make(path.join(windows, "System32", "whoami.exe"), ["/user", "/fo", "csv", "/nh"], {
    stdin: "ignore",
  });
  const user = sidIn(yield* spawner.spawn(whoami).pipe(checked("whoami")));
  if (user === undefined) {
    return yield* new ServiceProblem({ words: "Windows doesn't say who is signed in" });
  }
  const schtasks = path.join(windows, "System32", "schtasks.exe");
  const options = { stdin: "ignore" } as const;
  const name = `loft-server${place.suffix}`;
  /** Windows writes a task in its own way, so what was asked for is kept beside the program. */
  const file = path.join(place.bin, "task.xml");
  const query = ChildProcess.make(schtasks, ["/Query", "/TN", name], options);
  const isThere = spawner.spawn(query).pipe(checked("schtasks", query), Effect.isSuccess);
  const unwritten = unchanged(file);

  const put = Effect.gen(function* () {
    const before = yield* Effect.option(fs.readFileString(file, "utf-16le"));
    const text = taskOf(user, place);
    if (Option.isSome(before) && before.value.replace(/^\ufeff/, "") === text && (yield* isThere)) {
      return false;
    }
    yield* fs.writeFile(file, utf16(text));
    return true;
  }).pipe(unwritten);

  const startInManager = Effect.gen(function* () {
    const create = ChildProcess.make(schtasks, ["/Create", "/F", "/TN", name, "/XML", file], options);
    yield* spawner.spawn(create).pipe(checked("schtasks", create));
    const start = ChildProcess.make(schtasks, ["/Run", "/TN", name], options);
    yield* spawner.spawn(start).pipe(checked("schtasks", start));
  });

  // It ends the task alone, and not the program that this has started: that is told by the launcher's own way.
  const halt = Effect.gen(function* () {
    if (yield* isThere) {
      const disable = ChildProcess.make(schtasks, ["/Change", "/TN", name, "/DISABLE"], options);
      yield* spawner.spawn(disable).pipe(checked("schtasks", disable));
    }
    return false;
  });

  const removeInManager = Effect.gen(function* () {
    if (yield* isThere) {
      const remove = ChildProcess.make(schtasks, ["/Delete", "/F", "/TN", name], options);
      yield* spawner.spawn(remove).pipe(checked("schtasks", remove));
    }
    yield* fs.remove(file, { force: true });
  }).pipe(unwritten);

  return ServiceManager.of({ put, start: startInManager, halt, remove: removeInManager });
});

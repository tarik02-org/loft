import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Latch from "effect/Latch";

import { CrashLog } from "../src/CrashLog.ts";
import { AppEvent } from "../src/electron/ElectronApp.ts";
import type { ProcessGone } from "../src/electron/ElectronApp.ts";
import { makeRunning } from "../src/electron/running.ts";
import { shell } from "../src/shell.ts";
import { makeElectron } from "./standIns.ts";

const crashOf = (exitCode: number): ProcessGone => ({ process: "GPU", reason: "crashed", exitCode });

const linesIn = Effect.fnUntraced(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const text = yield* fs.readFileString(file);
  return text
    .split("\n")
    .slice(0, -1)
    .map((line) => JSON.parse(line));
});

/** Has a log of its own in a folder, and hands both over. */
const inFolder = <A, E, R>(use: (log: CrashLog["Service"], folder: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    return yield* Effect.flatMap(CrashLog, (log) => use(log, folder)).pipe(
      Effect.provide(makeElectron({ folder }).layer),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it.live("writes a line for each process that has crashed, and none for one that ended as it should", () =>
  Effect.gen(function* () {
    const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    const electron = makeElectron({ folder });
    const isPrepared = yield* Latch.make();
    const program = yield* shell(Effect.asVoid(isPrepared.open)).pipe(
      Effect.scoped,
      Effect.provide(electron.layer),
      Effect.forkChild,
    );
    yield* isPrepared.await;
    const address = "https://loft.example.com/threads/1?code=hidden#hidden";
    yield* electron.tellApp(AppEvent.ProcessGone({ process: "Page", reason: "clean-exit", exitCode: 0, address }));
    yield* electron.tellApp(AppEvent.ProcessGone({ process: "Page", reason: "oom", exitCode: 5, address }));
    yield* electron.tellApp(
      AppEvent.ProcessGone({ process: "Utility", name: "Network Service", reason: "killed", exitCode: 9 }),
    );
    yield* electron.tellApp(AppEvent.Ending());
    yield* Fiber.join(program);
    const versions = { app: "1.2.3", electron: "45.0.0", system: "linux 6.1 x64" };
    const at = expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
    expect(yield* linesIn(`${folder}/crashes.log`)).toEqual([
      { at, process: "Page", reason: "oom", exitCode: 5, page: "https://loft.example.com/threads/1", ...versions },
      { at, process: "Utility", name: "Network Service", reason: "killed", exitCode: 9, ...versions },
    ]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("has written all that crashed at once by the time that nobody hears events any more", () =>
  inFolder((log, folder) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const codes = Array.from({ length: 20 }, (_, index) => index);
      // Full, so that whoever takes no turns puts away what another one has just begun.
      yield* fs.writeFileString(`${folder}/crashes.log`, "a".repeat(1024 * 1024));
      yield* Effect.scoped(
        Effect.map(makeRunning(), (run) => {
          for (const code of codes) {
            run(log.add(crashOf(code)));
          }
        }),
      );
      const lines = yield* linesIn(`${folder}/crashes.log`);
      expect(lines.map(({ exitCode }) => exitCode)).toEqual(codes);
    }),
  ),
);

it.live("begins a new file once one is full, and keeps only the one before", () =>
  inFolder((log, folder) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      for (const [index, letter] of ["a", "b"].entries()) {
        yield* fs.writeFileString(`${folder}/crashes.log`, letter.repeat(1024 * 1024));
        yield* log.add(crashOf(index));
        expect(yield* linesIn(`${folder}/crashes.log`)).toMatchObject([{ exitCode: index }]);
        expect((yield* fs.readFileString(`${folder}/crashes.old.log`))[0]).toBe(letter);
      }
      expect(yield* fs.readDirectory(folder)).toHaveLength(2);
    }),
  ),
);

it.live("goes on where it cannot write", () =>
  inFolder((log, folder) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      yield* fs.makeDirectory(`${folder}/crashes.log`);
      yield* log.add(crashOf(1));
      yield* fs.remove(`${folder}/crashes.log`, { recursive: true });
      yield* log.add(crashOf(2));
      expect(yield* linesIn(`${folder}/crashes.log`)).toMatchObject([{ exitCode: 2 }]);
    }),
  ),
);

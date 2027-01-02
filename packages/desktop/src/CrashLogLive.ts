import * as ByteSize from "effect/ByteSize";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { bareAddress, Crash, isCrash } from "./Crash.ts";
import { CrashLog } from "./CrashLog.ts";
import { ElectronApp } from "./electron/ElectronApp.ts";
import type { ProcessGone } from "./electron/ElectronApp.ts";

/** Of one file, some thousand crashes. The one before is kept beside it. */
const FULL = ByteSize.mebibytes(1);

const encodeCrash = Schema.encodeEffect(Crash);

export const makeCrashLog = Effect.fn("makeCrashLog")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const app = yield* ElectronApp;
  const folder = yield* app.dataFolder;
  const versions = yield* app.versions;
  const file = path.join(folder, "crashes.log");
  const turn = yield* Semaphore.make(1);

  const lineOf = Effect.fnUntraced(function* ({ process, name, reason, exitCode, address }: ProcessGone) {
    const page = address === undefined ? undefined : bareAddress(address);
    return yield* encodeCrash({
      at: yield* DateTime.now,
      process,
      ...(name === undefined ? {} : { name }),
      reason,
      exitCode,
      ...(page === undefined ? {} : { page }),
      ...versions,
    });
  });
  const write = Effect.fnUntraced(function* (line: string) {
    yield* fs.makeDirectory(folder, { recursive: true });
    const before = yield* Effect.option(fs.stat(file));
    if (Option.isSome(before) && before.value.size >= FULL) {
      yield* fs.rename(file, path.join(folder, "crashes.old.log"));
    }
    yield* fs.writeFileString(file, `${line}\n`, { flag: "a" });
  });

  const add = Effect.fn("CrashLog.add")(function* (gone: ProcessGone) {
    if (!isCrash(gone)) {
      return;
    }
    yield* lineOf(gone).pipe(
      Effect.flatMap((line) => turn.withPermit(write(line))),
      Effect.catchTag(["PlatformError", "SchemaError"], (error) =>
        Effect.logError("A crash was not written down", { error }),
      ),
    );
  }, Effect.uninterruptible);

  return CrashLog.of({ add });
});

export const CrashLogLive = Layer.effect(CrashLog, makeCrashLog());

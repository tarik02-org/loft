import { LocalServerAnswer } from "@loft/domain/LocalServer";
import * as ErrorText from "@loft/utils/ErrorText";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { answers } from "./askProgram.ts";
import { ElectronApp } from "./electron/ElectronApp.ts";
import { ServerProgram } from "./ServerProgram.ts";

const decode = answers(LocalServerAnswer);

export const makeServerProgram = Effect.fn("makeServerProgram")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // As `electron-builder.yml` puts it there.
  const app = yield* ElectronApp;
  const program = path.join(yield* app.resources, "server", app.isWindows ? "loft.exe" : "loft");
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  return ServerProgram.of({
    isThere: Effect.orElseSucceed(fs.exists(program), () => false),
    ask: (args) =>
      spawner.spawn(ChildProcess.make(program, ["service", ...args])).pipe(
        decode,
        Stream.catchCause((cause) =>
          Stream.succeed<LocalServerAnswer>({ type: "problem", words: ErrorText.of(Cause.squash(cause)) }),
        ),
      ),
  });
});

export const ServerProgramLive = Layer.effect(ServerProgram, makeServerProgram());

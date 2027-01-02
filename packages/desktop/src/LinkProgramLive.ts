import * as ErrorText from "@loft/utils/ErrorText";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { answers } from "./askProgram.ts";
import { ElectronApp } from "./electron/ElectronApp.ts";
import { LinkAnswer } from "./linkAnswers.ts";
import { LinkProgram } from "./LinkProgram.ts";

const decode = answers(LinkAnswer);

export const makeLinkProgram = Effect.fn("makeLinkProgram")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // As `electron-builder.yml` puts it there.
  const app = yield* ElectronApp;
  const program = path.join(yield* app.resources, "cli", app.isWindows ? "loft.exe" : "loft");
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  const isThere = Effect.orElseSucceed(fs.exists(program), () => false);

  const ask = (args: ReadonlyArray<string>) =>
    spawner.spawn(ChildProcess.make(program, ["link", ...args, "--json"])).pipe(
      decode,
      Stream.catchTag(["PlatformError", "SchemaError"], (error) =>
        Stream.succeed<LinkAnswer>({ type: "problem", words: ErrorText.of(error) }),
      ),
    );

  return LinkProgram.of({ isThere, ask });
});

export const LinkProgramLive = Layer.effect(LinkProgram, makeLinkProgram());

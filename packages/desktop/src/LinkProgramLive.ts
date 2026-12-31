import * as ErrorText from "@loft/utils/ErrorText";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { ElectronApp } from "./electron/ElectronApp.ts";
import { LinkAnswer } from "./linkAnswers.ts";
import { LinkProgram } from "./LinkProgram.ts";

const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(LinkAnswer));

export const makeLinkProgram = Effect.fn("makeLinkProgram")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  // As `electron-builder.yml` puts it there.
  const app = yield* ElectronApp;
  const program = path.join(yield* app.resources, "cli", app.isWindows ? "loft.exe" : "loft");

  return LinkProgram.of({
    isThere: Effect.orElseSucceed(fs.exists(program), () => false),
    ask: (args) =>
      Stream.unwrap(
        Effect.map(spawner.spawn(ChildProcess.make(program, ["link", ...args, "--json"])), ({ stdout }) => stdout),
      ).pipe(
        Stream.decodeText(),
        Stream.splitLines,
        Stream.filter((line) => line !== ""),
        Stream.mapEffect((line) => decode(line)),
        Stream.catchCause((cause) =>
          Stream.succeed<LinkAnswer>({ type: "problem", words: ErrorText.of(Cause.squash(cause)) }),
        ),
      ),
  });
});

export const LinkProgramLive = Layer.effect(LinkProgram, makeLinkProgram());

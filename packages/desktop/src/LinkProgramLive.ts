import * as ErrorText from "@loft/utils/ErrorText";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import { makeAsking } from "./askProgram.ts";
import { ElectronApp } from "./electron/ElectronApp.ts";
import { LinkAnswer } from "./linkAnswers.ts";
import { LinkProgram } from "./LinkProgram.ts";

export const makeLinkProgram = Effect.fn("makeLinkProgram")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // As `electron-builder.yml` puts it there.
  const app = yield* ElectronApp;
  const program = path.join(yield* app.resources, "cli", app.isWindows ? "loft.exe" : "loft");
  const ask = yield* makeAsking(program, LinkAnswer);

  return LinkProgram.of({
    isThere: Effect.orElseSucceed(fs.exists(program), () => false),
    ask: (args) =>
      ask(["link", ...args, "--json"]).pipe(
        Stream.catchCause((cause) =>
          Stream.succeed<LinkAnswer>({ type: "problem", words: ErrorText.of(Cause.squash(cause)) }),
        ),
      ),
  });
});

export const LinkProgramLive = Layer.effect(LinkProgram, makeLinkProgram());

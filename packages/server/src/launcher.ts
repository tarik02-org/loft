import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";

import * as NodeCluster from "./adapters/NodeCluster.ts";
import * as NodeOutput from "./adapters/NodeOutput.ts";
import { makeAnswering } from "./launcher/answering.ts";
import { makeDesk } from "./launcher/desk.ts";
import { launching } from "./launcher/launching.ts";
import type { Signal } from "./launcher/launching.ts";
import { openLogFile } from "./launcher/logFile.ts";
import { makeVersions } from "./launcher/versions.ts";
import { BundleAbout, NAME } from "./site/BundleAbout.ts";
import { DataDirectory } from "./site/DataDirectory.ts";
import { DataDirectoryLive } from "./site/DataDirectoryLive.ts";
import { serveControl } from "./service/control.ts";
import { makePlace } from "./service/place.ts";
import { swapProgram } from "./service/swapProgram.ts";
import { VERSIONS } from "./site/launching.ts";
import { serviceFolder, systemOf } from "./site/ownComputer.ts";
import { entryOf } from "./telemetry/logEntry.ts";
import { lineOf, logFormat } from "./telemetry/logLine.ts";

// What starts Loft in the image and in the binary: each server is a process of its own, whose port this one holds.

const isSource = import.meta.url.endsWith(".ts");
const SERVER = new URL(isSource ? "main.ts" : "server.mjs", import.meta.url);
const ABOUT = new URL(`../${NAME}`, import.meta.url);
const SIGNALS = ["SIGINT", "SIGTERM"] as const;

const decodeAbout = Schema.decodeEffect(BundleAbout);

/** Its log is among that of the servers, and is written as theirs. */
const loggers = Effect.gen(function* () {
  const line = lineOf(yield* logFormat);
  return new Set([
    Logger.make((options) => {
      NodeOutput.write(`${line(entryOf(options))}\n`);
    }),
  ]);
});

/** What the last server has ended with, and this program ends with too. */
let ended = 1;

const launcher = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const signals = yield* Queue.unbounded<Signal>();
  for (const signal of SIGNALS) {
    process.on(signal, () => void Queue.offerUnsafe(signals, signal));
  }
  const name = isSource
    ? "dev"
    : (yield* decodeAbout(yield* fs.readFileString(yield* path.fromFileUrl(ABOUT)))).version;
  const isService = Option.isSome(yield* serviceFolder);
  const folder = path.join((yield* DataDirectory).path, VERSIONS);
  const versions = yield* makeVersions(
    folder,
    { name, file: yield* path.fromFileUrl(SERVER), env: isSource ? {} : { LOFT_VERSION: name } },
    { keepsNewer: isService },
  );
  const desk = yield* makeDesk();
  if (!isService) {
    ended = yield* launching({ start: NodeCluster.start, versions, signals, desk });
    return;
  }
  const place = yield* makePlace(systemOf(process.platform));
  NodeOutput.keepBy(yield* openLogFile(place.log));
  if (place.system !== "windows") {
    // Left by one that was killed. Two at once have the same database, which only one of them gets.
    yield* fs.remove(place.control, { force: true });
  }
  yield* serveControl(place.control, yield* makeAnswering({ desk, versions, folder, signals }));
  ended = yield* launching({
    start: NodeCluster.start,
    versions,
    signals,
    desk,
    onLasted: (version) =>
      swapProgram(place, version.name).pipe(
        Effect.catchTag("PlatformError", (error) =>
          Effect.logWarning("The program of Loft was not replaced by the newer one", { error }),
        ),
        Effect.provideService(FileSystem.FileSystem, fs),
      ),
  });
}).pipe(
  Effect.scoped,
  Effect.provide(Layer.provideMerge(DataDirectoryLive, Layer.merge(NodeServices.layer, NodeCrypto.layer))),
  Effect.provideServiceEffect(Logger.CurrentLoggers, loggers),
);

// In a fiber of its own: this one is interrupted by a signal, and the servers decide how long they take to stop.
Effect.flatMap(Effect.forkDetach(launcher), Fiber.join).pipe(
  Effect.uninterruptible,
  NodeRuntime.runMain({
    teardown: (_exit, onExit) => {
      onExit(ended);
    },
  }),
);

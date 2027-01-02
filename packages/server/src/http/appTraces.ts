import type { AppReport } from "@loft/domain/Diagnostics";
import { TraceMap } from "@jridgewell/trace-mapping";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { keptFolder } from "./keptFiles.ts";
import { Plugins } from "../plugins/Plugins.ts";
import { OwnApp } from "../updates/OwnApp.ts";
import { filesIn, withNames } from "../telemetry/traceNames.ts";

/**
 * Puts the names of our files into the traces of a report, by the maps that each build leaves beside its files. A page
 * may be of another version than this server, so they are also looked for where the files of all are kept.
 */
export const makeAppTraces = Effect.fn("makeAppTraces")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const plugins = yield* Plugins;
  const app = yield* OwnApp;
  const kept = yield* keptFolder;

  const read = (name: string) => {
    const inPlugins = Effect.flatMap(plugins.partOf(name), Effect.fromNullishOr);
    const folders = [app.root(), kept].filter((folder) => folder !== undefined);
    return Effect.firstSuccessOf([
      ...folders.map((folder) => fs.readFile(path.join(folder, "assets", name))),
      inPlugins,
    ]).pipe(Effect.map((bytes) => new TextDecoder().decode(bytes)));
  };
  const open = (name: string) =>
    Effect.gen(function* () {
      const map = yield* read(`${name}.map`);
      return { code: yield* read(name), map: yield* Effect.try(() => new TraceMap(map)) };
    }).pipe(
      Effect.map((file) => [[name, file] as const]),
      // Without a map its lines stay as they are.
      Effect.orElseSucceed(() => []),
    );

  return Effect.fnUntraced(function* (report: AppReport) {
    const names = new Set(report.logs.flatMap(({ fault = "" }) => [...filesIn(fault)]));
    const files = new Map((yield* Effect.forEach(names, open)).flat());
    return {
      ...report,
      logs: report.logs.map((log) => (log.fault === undefined ? log : { ...log, fault: withNames(log.fault, files) })),
    };
  });
});

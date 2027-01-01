// @module-tag database
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";

import { LONGEST_START, makeSpawned, serverProcess } from "./support/loft/spawnedServer.ts";
import type { Program } from "./support/loft/spawnedServer.ts";

const PROGRAMS: ReadonlyArray<Program> = ["main", "launcher"];

it.live.each(PROGRAMS)(
  "ends with code 0 once it was told to stop, from %s",
  (program) =>
    Effect.gen(function* () {
      const server = yield* makeSpawned({}, program);
      yield* server.start;
      expect(yield* server.stop).toBe(0);
    }),
  LONGEST_START,
);

it.live.each([
  ...PROGRAMS.map((program) => ({ program, variables: { LOFT_PORT: "the pier" }, missing: "LOFT_PORT" })),
  { program: "main" as const, variables: { LOFT_CLUSTER_PORT: "5400" }, missing: "LOFT_DATABASE_URL" },
  { program: "main" as const, variables: { LOFT_CLUSTER_PORT: "0" }, missing: "LOFT_CLUSTER_PORT" },
])(
  "ends with code 1 and explains $missing once in JSON, from $program",
  ({ program, variables, missing }) =>
    Effect.gen(function* () {
      const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const handle = yield* (yield* ChildProcessSpawner.ChildProcessSpawner).spawn(
        serverProcess(
          {
            PATH: process.env["PATH"],
            HOME: dir,
            LOFT_DATA_DIR: `${dir}/data`,
            LOFT_LOG_FORMAT: "json",
            ...variables,
          },
          program,
        ),
      );
      const said = yield* Stream.runCollect(Stream.splitLines(Stream.decodeText(handle.all)));
      expect(yield* handle.exitCode).toBe(1);
      const why = said.filter((line) => line.includes(missing));
      expect(why.map((line) => JSON.parse(line))).toMatchObject([{ level: "FATAL", message: "Loft did not start" }]);
    }).pipe(Effect.provide(NodeServices.layer)),
  LONGEST_START,
);

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";

import { configure } from "./scripts.ts";

const bytesOf = (text: string) => new TextEncoder().encode(text);

it.effect("lets several sessions configure Antigravity at once without colliding on temporary files", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const folder = yield* fs.makeTempDirectoryScoped();
    const codes = yield* Effect.forEach(
      Array.from({ length: 12 }, (_, index) => index),
      (index) => {
        const [program = "sh", ...args] = configure(folder, `session-${index}`);
        const stdin = Stream.make(bytesOf(`Prompt ${index}\n`));
        return spawner.exitCode(ChildProcess.make(program, args, { stdin }));
      },
      { concurrency: "unbounded" },
    );
    expect(codes.map(Number)).toEqual(Array.from({ length: 12 }, () => 0));

    const files = yield* fs.readDirectory(`${folder}/home/.gemini/config/plugins/loft`);
    expect(files.toSorted()).toEqual(["mcp_config.json", "plugin.json"]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

import * as NodeServices from "@effect/platform-node/NodeServices";
import { waitFor, waitUntil } from "@loft/domain/testing/waiting";
import { Environments } from "@loft/plugin/server/Environments";
import { makeHarnessTools, toolsThere } from "@loft/plugin/server/HarnessTools";
import { BOAT, boat, EnvironmentsHere } from "@loft/plugin/testing/environmentHere";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { expect, it } from "@effect/vitest";

import { utf8 } from "./support/plain.ts";

// The pipes over which a program on a host has Loft's tools. What is said over them is in `harnessTools.test.ts`.

const provided = Effect.provide(Layer.provideMerge(EnvironmentsHere, NodeServices.layer));

/** Answers with a way to have a program ask for the tools, and to hear what it is told until it ends. */
const toolsOnBoat = Effect.gen(function* () {
  const directory = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  yield* makeHarnessTools({ program: "Boat", environment: BOAT, directory, tools: () => [], call: () => Effect.never });
  const { open } = yield* Environments;
  return Effect.fnUntraced(function* (id: number) {
    let told = "";
    const stdout = (bytes: Uint8Array) => {
      told += new TextDecoder().decode(bytes);
    };
    const program = yield* open(BOAT, { argv: toolsThere(directory) }, { stdout, stderr: () => {} });
    yield* program.write(utf8(`{"jsonrpc":"2.0","id":${id},"method":"tools/list"}\n`));
    const list = yield* Effect.sync(() => told).pipe(
      waitUntil(`the list for program ${id}`, (all) => all.includes('"tools"')),
    );
    yield* program.closeInput;
    yield* program.exited.pipe(waitFor(`all of program ${id} to be gone`));
    return list;
  });
});

it.live("are found by both ends where these make them at the same moment", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const programs = yield* fs.makeTempDirectoryScoped();
    // For each end, the other one was a moment sooner.
    const late = `#!/bin/sh\nPATH='${process.env["PATH"] ?? ""}'\nmkfifo "$1"\nexit 1\n`;
    yield* fs.writeFileString(`${programs}/mkfifo`, late, { mode: 0o755 });
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        boat.path = `${programs}:${process.env["PATH"] ?? ""}`;
      }),
      () =>
        Effect.sync(() => {
          delete boat.path;
        }),
    );
    expect(yield* (yield* toolsOnBoat)(1)).toContain('"id":1');
  }).pipe(Effect.scoped, provided),
);

it.live("leave nothing behind that would take what is for the next program", () =>
  Effect.gen(function* () {
    const lives = yield* toolsOnBoat;
    expect([yield* lives(1), yield* lives(2)]).toEqual([
      expect.stringContaining('"id":1'),
      expect.stringContaining('"id":2'),
    ]);
  }).pipe(Effect.scoped, provided),
);

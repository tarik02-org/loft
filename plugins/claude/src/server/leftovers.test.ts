import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { afterAll, expect, it } from "@effect/vitest";

import { sweep } from "./leftovers.ts";

const before = process.env["TMPDIR"];
afterAll(() => {
  if (before === undefined) {
    delete process.env["TMPDIR"];
  } else {
    process.env["TMPDIR"] = before;
  }
});

/** No system gives a process this ID. */
const DEAD = 99_999_999;

it.live("deletes what programs of a killed server left, and nothing else that has a name like it", () =>
  Effect.gen(function* () {
    const left = yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const folder = yield* fs.makeTempDirectoryScoped();
      process.env["TMPDIR"] = folder;
      const folders = [
        `loft-claude-${DEAD}-aB3xYz/config`,
        `claude-resume-1/projects/loft-${DEAD}`,
        // Of a server that runs, and of the user's own.
        `loft-claude-${process.ppid}-aB3xYz/config`,
        `claude-resume-2/projects/loft-${process.ppid}`,
        "claude-resume-3/projects/-home-me",
        "claude-resume-4",
        "loft-claude-notes",
        `loft-claude-${DEAD}`,
        `loft-claude-${DEAD}-aB3xYz.bak`,
      ];
      yield* Effect.forEach(folders, (name) => fs.makeDirectory(`${folder}/${name}`, { recursive: true }));
      yield* fs.writeFileString(`${folder}/loft-claude-engine.md`, "notes");
      yield* sweep();
      return (yield* fs.readDirectory(folder)).toSorted();
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));
    expect(left).toEqual(
      [
        `loft-claude-${process.ppid}-aB3xYz`,
        "claude-resume-2",
        "claude-resume-3",
        "claude-resume-4",
        "loft-claude-notes",
        `loft-claude-${DEAD}`,
        `loft-claude-${DEAD}-aB3xYz.bak`,
        "loft-claude-engine.md",
      ].toSorted(),
    );
  }),
);

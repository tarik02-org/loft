// @module-tag database
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { CommandFiles } from "../src/commandFiles/CommandFiles.ts";
import { Folders } from "../src/folders/Folders.ts";
import { environment, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";

// How a file is read is in `commandFile.test.ts`. Here is which files of a project are read.

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })("commands in the folders of a project", (it) => {
  it.effect("are found as the files are now, for both programs, and the first one of a name counts", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const env = yield* environment((yield* zone).id);
      const { projectId } = yield* thread([env]);
      yield* (yield* Folders).add(projectId, { environmentId: env.id, path: env.cwd }, "person");
      const look = (yield* CommandFiles).of(projectId);
      const write = Effect.fnUntraced(function* (path: string, text: string) {
        const at = `${env.cwd}/${path}`;
        yield* fs.makeDirectory(at.slice(0, at.lastIndexOf("/")), { recursive: true });
        yield* fs.writeFileString(at, text);
      });
      expect(yield* look).toEqual([]);
      yield* write(".claude/commands/review.md", "---\ndescription: Reads it\n---\nRead $0.");
      yield* write(".claude/commands/tides/check.md", "Check them.");
      yield* write(".claude/commands/notes.txt", "Nothing");
      yield* write(".opencode/commands/review.md", "Another one.");
      yield* write(".opencode/command/old/way.md", "As before, $1.");
      expect((yield* look).map(({ word, about, first }) => [word, about, first])).toEqual([
        ["review", "Reads it", 0],
        ["tides:check", "Check them.", 0],
        ["old/way", "As before, $1.", 1],
      ]);
      yield* fs.remove(`${env.cwd}/.claude`, { recursive: true });
      expect((yield* look).map(({ about }) => about)).toEqual(["Another one.", "As before, $1."]);
    }),
  );
});

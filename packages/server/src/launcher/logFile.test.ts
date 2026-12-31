import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { expect, layer } from "@effect/vitest";

import { openLogFile } from "./logFile.ts";

layer(NodeServices.layer)((it) => {
  it.effect("has all that was said by the end, after what was there, and does not grow without end", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = `${yield* fs.makeTempDirectoryScoped()}/log`;
      const say = (...texts: ReadonlyArray<string>) =>
        Effect.scoped(
          Effect.map(openLogFile(path, 10), (write) => {
            texts.forEach(write);
          }),
        );
      yield* say("one ", "two ");
      yield* say("three four ");
      expect(yield* fs.readFileString(path)).toBe("one two three four ");
      yield* say("five");
      expect(yield* fs.readFileString(path)).toBe("five");
      expect(yield* fs.readFileString(`${path}.before`)).toBe("one two three four ");
    }),
  );
});

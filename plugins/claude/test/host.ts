import { ModelId } from "@loft/domain/Model";
import type { HarnessPlace, PlacedHarness } from "@loft/plugin/server/Harnesses";
import { BOAT } from "@loft/plugin/testing/environmentHere";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { KIND } from "../src/server/claudeCode.ts";

// A machine where somebody has signed in to Claude Code: this one, and the sign-in is a key for the stand-in.

/** Nothing is downloaded where nobody says from where. */
export const NO_REGISTRY = Effect.succeed("http://127.0.0.1:9");

export const MODEL_THERE = ModelId.make("boat/claude-opus-5-6");

/** A folder with a Claude Code in it that asks the stand-in, whatever Loft says of keys and addresses. */
export const makeHarness = Effect.fnUntraced(function* (command: string, url: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "loft-boat-" });
  const program = path.join(root, "claude");
  yield* fs.writeFileString(
    program,
    `#!/bin/sh\nANTHROPIC_BASE_URL='${url}' ANTHROPIC_API_KEY=made-up exec '${command}' "$@"\n`,
    { mode: 0o755 },
  );
  return {
    name: "boat",
    kind: KIND,
    environment: BOAT,
    folder: path.join(root, "account"),
    program,
    models: [],
  } satisfies HarnessPlace & PlacedHarness;
}, Effect.orDie);

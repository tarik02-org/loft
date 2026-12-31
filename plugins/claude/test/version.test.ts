import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { expect, it } from "@effect/vitest";

import { CLAUDE_CODE } from "../src/server/builds.ts";

const Program = Schema.fromJsonString(
  Schema.Struct({ optionalDependencies: Schema.Record(Schema.String, Schema.String) }),
);
const decodeProgram = Schema.decodeUnknownEffect(Program);
const Sdk = Schema.fromJsonString(Schema.Struct({ claudeCodeVersion: Schema.String }));
const decodeSdk = Schema.decodeUnknownEffect(Sdk);
const PINNED = /"@anthropic-ai\/claude-agent-sdk": (?<version>\S+)/;

it.live("takes the program of the SDK's own version, and no range of either", () =>
  Effect.gen(function* () {
    const { sdk, programs } = yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const read = (path: string) => fs.readFileString(new URL(path, import.meta.url).pathname);
      const { optionalDependencies } = yield* decodeProgram(yield* read("../program/package.json"));
      const version = PINNED.exec(yield* read("../../../pnpm-workspace.yaml"))?.groups?.["version"];
      return { sdk: version, programs: [...new Set(Object.values(optionalDependencies))] };
    }).pipe(Effect.provide(NodeServices.layer));
    expect(sdk).toMatch(/^\d+\.\d+\.\d+$/);
    expect(programs).toEqual([sdk]);
  }),
);

it.live("asks for a Claude Code at least as new as the one that the SDK is made with", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = new URL("../node_modules/@anthropic-ai/claude-agent-sdk/package.json", import.meta.url);
    const { claudeCodeVersion } = yield* decodeSdk(yield* fs.readFileString(file.pathname));
    expect(CLAUDE_CODE).toBe(claudeCodeVersion);
  }).pipe(Effect.provide(NodeServices.layer)),
);

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ReleaseFiles from "@loft/domain/ReleaseFiles";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { expect, it } from "@effect/vitest";

const ROOT = new URL("../../../", import.meta.url).pathname;

it.live.each(["README.md", "docs/server/install.md", "packages/ci/src/Preview.ts"])(
  "gets the server for each system by the command in %s",
  (page) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const [name = ""] = /loft-[\w-]*\$\(uname[^)]*\)\.tar\.gz/.exec(yield* fs.readFileString(`${ROOT}${page}`)) ?? [];
      const on = (system: string) =>
        spawner.string(ChildProcess.make("sh", ["-c", `uname() { echo "${system}"; }; printf %s "${name}"`]));

      expect(yield* on("Linux x86_64")).toBe(ReleaseFiles.SERVER_LINUX_X64);
      expect(yield* on("Linux aarch64")).toBe(ReleaseFiles.SERVER_LINUX_ARM64);
      expect(yield* on("Darwin arm64")).toBe(ReleaseFiles.SERVER_MACOS);
    }).pipe(Effect.provide(NodeServices.layer)),
);

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as GitHub from "./GitHub.ts";
import * as Passed from "./Passed.ts";

const said = Effect.fnUntraced(function* (
  event: string,
  artifacts: ReadonlyArray<string>,
  newer: Effect.Effect<boolean, GitHub.GitHubError> = Effect.succeed(false),
) {
  const fs = yield* FileSystem.FileSystem;
  const output = yield* fs.makeTempFileScoped();
  const github = Layer.mock(GitHub.GitHub, {
    hasArtifact: (name) => Effect.succeed(artifacts.includes(name)),
    hasNewerRun: () => newer,
  });
  const env = {
    GITHUB_EVENT_NAME: event,
    GITHUB_RUN_NUMBER: "7",
    GITHUB_REF_NAME: "master",
    GITHUB_OUTPUT: output,
  };
  yield* Passed.leftToDoOf("c0ffee").pipe(
    Effect.provide(Layer.merge(github, ConfigProvider.layer(ConfigProvider.fromUnknown(env)))),
  );
  const lines = (yield* fs.readFileString(output)).trim().split("\n");
  return lines.filter((line) => line.endsWith("=true")).map((line) => line.slice(0, -"=true".length));
});

const SHARDS = [1, 2, 3, 4].map((shard) => `passed-database-${shard}-c0ffee`);

layer(NodeServices.layer)((it) => {
  it.effect("leaves out what has passed for the very same files, all of it", () =>
    Effect.gen(function* () {
      expect(yield* said("push", [])).toEqual(["check", "test", "database", "packages", "server"]);
      expect(yield* said("push", ["passed-check-c0ffee", "passed-test-beef"])).toEqual([
        "test",
        "database",
        "packages",
        "server",
      ]);
      expect(yield* said("push", SHARDS.slice(1))).toContain("database");
      expect(yield* said("push", SHARDS)).not.toContain("database");
      expect(yield* said("pull_request", ["passed-test-c0ffee"])).toEqual(["check", "database", "packages"]);
    }),
  );

  it.effect("leaves all of it to a newer push that waits, and nothing where GitHub does not say so", () =>
    Effect.gen(function* () {
      expect(yield* said("push", [], Effect.succeed(true))).toEqual([]);
      const failed = Effect.fail(new GitHub.GitHubError({ request: "", description: "", cause: undefined }));
      expect(yield* said("push", [], failed)).toContain("server");
      expect(yield* said("pull_request", [], Effect.succeed(true))).toContain("test");
    }),
  );
});

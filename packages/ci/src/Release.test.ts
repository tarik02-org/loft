import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { describe, expect, it } from "@effect/vitest";

import * as GitHub from "./GitHub.ts";
import * as Release from "./Release.ts";

const CHANGELOG = `# @loft/server

## 0.2.0

### Minor Changes

- abc1234: Links open in the app.

## 0.1.0

### Minor Changes

- def5678: The first release.
`;

/** SHA-256 of a file with nothing in it, as all are here. */
const NOTHING = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

/** A checkout at `version`, of a repository with these tags. What is made there is recorded, and what the step answers. */
const releasing = (version: string, tags: ReadonlyArray<string>) => {
  const made: Array<string> = [];
  const said: Array<string> = [];
  const layer = Layer.mergeAll(
    Layer.succeed(
      GitHub.GitHub,
      GitHub.GitHub.of({
        packageVersions: Effect.succeed([]),
        deletePackageVersion: () => Effect.void,
        openPullRequests: Effect.succeed([]),
        hasTag: (tag) => Effect.succeed(tags.includes(tag)),
        createTag: (tag, commit) => Effect.sync(() => void made.push(`tag ${tag} at ${commit}`)),
        createRelease: (tag, notes, files, isLatest) =>
          Effect.sync(
            () =>
              void made.push(
                `${isLatest ? "latest " : ""}release ${tag}: ${notes}`,
                ...files.map(({ name, bytes }) => (name === "SHA256SUMS" ? new TextDecoder().decode(bytes) : name)),
              ),
          ),
        tellInIssue: () => Effect.void,
        renewPrerelease: () => Effect.succeed(true),
        deleteRelease: () => Effect.void,
        renewComment: () => Effect.void,
        deleteComment: () => Effect.void,
        hasArtifact: () => Effect.succeed(false),
        hasNewerRun: () => Effect.succeed(false),
      }),
    ),
    NodeCrypto.layer,
    Path.layer,
    FileSystem.layerNoop({
      readDirectory: () => Effect.succeed(["loft-linux-x64.tar.gz", "Loft-0.2.0-mac-arm64.zip"]),
      readFile: () => Effect.succeed(new Uint8Array()),
      readFileString: (path) =>
        Effect.succeed(path.endsWith("CHANGELOG.md") ? CHANGELOG : JSON.stringify({ name: "@loft/server", version })),
      writeFileString: (_path, text) => Effect.sync(() => void said.push(text)),
    }),
    ConfigProvider.layer(ConfigProvider.fromUnknown({ GITHUB_SHA: "c0ffee", GITHUB_OUTPUT: "/output" })),
  );
  return { made, said, layer };
};

describe("a release", () => {
  it.live("tags a version that has no tag", () =>
    Effect.gen(function* () {
      const { made, said, layer } = releasing("0.2.0", ["v0.1.0"]);
      yield* Effect.provide(Release.tag(Release.LOFT), layer);
      expect(made).toEqual(["tag v0.2.0 at c0ffee"]);
      expect(said.join("")).toContain("released=true\nversion=0.2.0\n");
    }),
  );

  it.live("is not made twice, and not before there is a version", () =>
    Effect.gen(function* () {
      for (const [version, tags] of [
        ["0.2.0", ["v0.1.0", "v0.2.0"]],
        ["0.0.0", []],
      ] as const) {
        const { made, said, layer } = releasing(version, tags);
        yield* Effect.provide(Release.tag(Release.LOFT), layer);
        expect(made).toEqual([]);
        expect(said.join("")).toBe("released=false\n");
      }
    }),
  );

  it.live("has the part of the changelog that is about it, and the files with their checksums", () =>
    Effect.gen(function* () {
      const { made, layer } = releasing("0.2.0", ["v0.2.0"]);
      yield* Effect.provide(Release.publish(Release.LOFT, "0.2.0", "release"), layer);
      expect(made).toEqual([
        "latest release v0.2.0: ### Minor Changes\n\n- abc1234: Links open in the app.",
        "Loft-0.2.0-mac-arm64.zip",
        "loft-linux-x64.tar.gz",
        `${NOTHING}  Loft-0.2.0-mac-arm64.zip\n${NOTHING}  loft-linux-x64.tar.gz\n`,
      ]);
      expect(Release.changelogSection(CHANGELOG, "0.1.0")).toBe("### Minor Changes\n\n- def5678: The first release.");
      expect(Release.changelogSection(CHANGELOG, "0.3.0")).toBeUndefined();
    }),
  );

  it.live("of Claude Agent has tags of its own, and is never the latest one", () =>
    Effect.gen(function* () {
      const { made, layer } = releasing("0.2.0", ["v0.2.0"]);
      yield* Effect.provide(
        Effect.andThen(Release.tag(Release.CLAUDE_AGENT), Release.publish(Release.CLAUDE_AGENT, "0.2.0", "dist")),
        layer,
      );
      expect(made.slice(0, 2)).toEqual([
        "tag claude-agent-v0.2.0 at c0ffee",
        "release claude-agent-v0.2.0: ### Minor Changes\n\n- abc1234: Links open in the app.",
      ]);
    }),
  );
});

/** What is written where the contract has this number, and Claude Agent was released for 1. */
const written = Effect.fnUntraced(function* (contract: number) {
  const files = new Map<string, string>();
  const layer = FileSystem.layerNoop({
    readFileString: (path) =>
      Effect.succeed(
        path.endsWith("contract.ts") ? `export const CONTRACT_VERSION = ${contract};` : `{ "loft": { "contract": 1 } }`,
      ),
    writeFileString: (path, text) => Effect.sync(() => void files.set(path, text)),
  });
  yield* Effect.provide(Release.followContract, layer);
  return Object.fromEntries(files);
});

it.live("gives Claude Agent a version whenever the contract has another number, and else none", () =>
  Effect.gen(function* () {
    expect(yield* written(1)).toEqual({});
    expect(yield* written(2)).toEqual({
      "plugins/claude/package.json": `{ "loft": { "contract": 2 } }`,
      ".changeset/claude-agent-for-contract-2.md":
        '---\n"@loft/plugin-claude": minor\n---\n\nFor versions of Loft with contract 2.\n',
    });
  }),
);

/** As `changeset status` says it once `master` has moved on: also of packages that have no version. */
const STATUS = {
  changesets: [],
  releases: [
    { name: "@loft/lint", type: "none", oldVersion: "0.0.0", changesets: [] },
    { name: "@loft/server", type: "minor", oldVersion: "0.1.0", newVersion: "0.2.0", changesets: ["one"] },
  ],
};

/** What the title is where these files are in `.changeset`, and `changeset status` ends with this code. */
const titled = Effect.fnUntraced(function* (changesets: ReadonlyArray<string>, code: number) {
  const said: Array<string> = [];
  const layer = Layer.mergeAll(
    Layer.mock(ChildProcessSpawner.ChildProcessSpawner, {
      exitCode: () => Effect.succeed(ChildProcessSpawner.ExitCode(code)),
    }),
    Path.layer,
    FileSystem.layerNoop({
      makeTempDirectoryScoped: () => Effect.succeed("/tmp/status"),
      readDirectory: () => Effect.succeed(["README.md", "config.json", ...changesets]),
      readFileString: () => Effect.succeed(JSON.stringify(STATUS)),
      writeFileString: (_path, text) => Effect.sync(() => void said.push(text)),
    }),
    ConfigProvider.layer(ConfigProvider.fromUnknown({ GITHUB_OUTPUT: "/output" })),
  );
  yield* Effect.provide(Release.title, layer);
  return said.join("");
});

it.live("is named by the version of Loft, whatever else has changed that has none", () =>
  Effect.gen(function* () {
    expect(yield* titled(["one.md"], 0)).toBe("title=chore: release 0.2.0\n");
  }),
);

it.live("has no version where nothing waits for one, and fails where changesets do not say it", () =>
  Effect.gen(function* () {
    // `changeset status` fails there too.
    expect(yield* titled([], 1)).toBe("title=chore: release\n");
    expect(yield* Effect.flip(titled(["one.md"], 1))).toMatchObject({ _tag: "NextUnknown" });
  }),
);

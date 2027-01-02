import * as ReleaseFiles from "@loft/domain/ReleaseFiles";
import { LOFT_KEYS } from "@loft/domain/Signed";
import * as ChildProcessUtils from "@loft/utils/ChildProcessUtils";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Digest from "effect/crypto/Digest";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Changesets from "./Changesets.ts";
import * as GitHub from "./GitHub.ts";
import * as Repository from "./Repository.ts";
import * as Workflow from "./Workflow.ts";

/** What has a version of its own. Changesets keep that and its changelog in a package. */
export interface Versioned {
  readonly package: string;
  /** The folder of that. */
  readonly folder: string;
}
/** What has releases of its own too. */
interface Released extends Versioned {
  /** What its tags begin with, before the version. */
  readonly tags: string;
  /** Whether its releases are the latest ones of the repository. */
  readonly isLatest: boolean;
}
export const LOFT: Released = { package: "@loft/server", folder: "packages/server", tags: "v", isLatest: true };
export const CLAUDE_AGENT: Released = {
  package: "@loft/plugin-claude",
  folder: "plugins/claude",
  tags: "claude-agent-v",
  isLatest: false,
};
/** All that is in Rust. */
export const CRATES = "crates";
/** Loft gives it out, so it is released with that. */
export const LINK: Versioned = { package: "@loft/cli", folder: `${CRATES}/cli` };
/** Its packages are in the releases of Loft, by the version of that. */
const DESKTOP: Versioned = { package: "@loft/desktop", folder: "packages/desktop" };
/** Every other package goes without a version, and a changeset may not name it. */
export const VERSIONED: ReadonlyArray<Versioned> = [LOFT, CLAUDE_AGENT, LINK, DESKTOP];
/** Whether there is a key to sign with, for workflows. */
export const isSigned = String(LOFT_KEYS.length > 0);
/** Before the first release. */
const UNRELEASED = "0.0.0";

/** The lines under `## <version>` in a changelog of changesets, up to the next version. */
export const changelogSection = (changelog: string, version: string): string | undefined => {
  const lines = changelog.split("\n");
  const start = lines.indexOf(`## ${version}`);
  if (start === -1) {
    return undefined;
  }
  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  const section = lines
    .slice(start + 1, end === -1 ? undefined : end)
    .join("\n")
    .trim();
  return section === "" ? undefined : section;
};

const decodeStatus = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      releases: Schema.Array(
        // A package without a version stands there too, with nothing to release, once it has changed.
        Schema.Struct({ name: Schema.String, newVersion: Schema.optionalKey(Schema.String) }),
      ),
    }),
  ),
);

/** Changesets do not say what is next. Going on without them would name a version that is too low. */
export class NextUnknown extends Schema.TaggedError<NextUnknown>()("NextUnknown", {}) {
  override get message(): string {
    return "`changeset status` failed, and says above why. So nobody knows the next version";
  }
}

/** The version of the next release of each; none where nothing waits for one. */
export const next = Effect.scoped(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const file = path.join(yield* fs.makeTempDirectoryScoped({ prefix: "loft-changesets-" }), "status.json");
    const waiting = yield* Changesets.namesIn(".");
    if (waiting.length === 0) {
      return () => undefined;
    }
    const code = yield* spawner.exitCode(
      ChildProcess.make("pnpm", ["changeset", "status", `--output=${file}`], ChildProcessUtils.inheritStdio),
    );
    if (code !== 0) {
      return yield* new NextUnknown();
    }
    const { releases } = yield* decodeStatus(yield* fs.readFileString(file));
    return (one: Versioned) => releases.find(({ name }) => name === one.package)?.newVersion;
  }),
);

/** The title of the pull request that makes the next release, with its version, as the output `title`. */
export const title = Effect.flatMap(next, (versionOf) => {
  const named = [
    { name: "", version: versionOf(LOFT) },
    { name: "claude agent ", version: versionOf(CLAUDE_AGENT) },
    { name: "the desktop app ", version: versionOf(DESKTOP) },
  ].find(({ version }) => version !== undefined);
  return Workflow.setOutputs({
    title: named === undefined ? "chore: release" : `chore: release ${named.name}${named.version}`,
  });
});

/** People get Loft Link from their Loft, so a version of it needs one of Loft. */
export const followLink = Effect.flatMap(next, (versionOf) => {
  const version = versionOf(LINK);
  return version === undefined || versionOf(LOFT) !== undefined
    ? Effect.void
    : Effect.flatMap(FileSystem.FileSystem, (fs) =>
        fs.writeFileString(
          `.changeset/loft-cli-${version}.md`,
          `---\n"${LOFT.package}": patch\n---\n\nLoft Link ${version} for your computers.\n`,
        ),
      );
});

/** Where Cargo has the version of Loft Link, in what stands before it and what stands behind. */
const IN_CARGO = [
  [`${LINK.folder}/Cargo.toml`, /^(\[package\]\nname = "loft-cli"\nversion = ")[^"]*(")/m],
  [`${CRATES}/Cargo.lock`, /^(name = "loft-cli"\nversion = ")[^"]*(")/m],
] as const;

/** Has Cargo know the version that changesets have for Loft Link. */
export const writeLinkVersion = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const version = yield* Workflow.versionOf(LINK.folder);
  yield* Effect.forEach(
    IN_CARGO,
    Effect.fnUntraced(function* ([file, place]) {
      const text = yield* fs.readFileString(file);
      if (!place.test(text)) {
        return yield* Effect.die(new Error(`${file} does not say which version Loft Link has`));
      }
      return yield* fs.writeFileString(file, text.replace(place, `$1${version}$2`));
    }),
    { discard: true },
  );
});

const CONTRACT = /CONTRACT_VERSION = (?<version>\d+)/;
const BUILT_FOR = /"contract": (?<version>\d+)/;

/**
 * Plugins that were built for another contract do not run. So where that has another number than Claude Agent was
 * released for last, it gets a version too, in the same release.
 */
export const followContract = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const about = `${CLAUDE_AGENT.folder}/package.json`;
  const written = yield* fs.readFileString(about);
  const now = CONTRACT.exec(yield* fs.readFileString("packages/plugin/src/contract.ts"))?.groups?.["version"];
  const before = BUILT_FOR.exec(written)?.groups?.["version"];
  if (now === undefined || before === undefined) {
    return yield* Effect.die(
      new Error("Nobody knows which contract there is, or which one Claude Agent was built for"),
    );
  }
  if (now !== before) {
    yield* fs.writeFileString(about, written.replace(BUILT_FOR, `"contract": ${now}`));
    yield* fs.writeFileString(
      `.changeset/claude-agent-for-contract-${now}.md`,
      `---\n"${CLAUDE_AGENT.package}": minor\n---\n\nFor versions of Loft with contract ${now}.\n`,
    );
  }
  return undefined;
});

/** Tags its version once the pull request of that is merged, and says in the output `released` whether it did. */
export const tag = Effect.fn("Release.tag")(function* ({ folder, tags }: Released) {
  const github = yield* GitHub.GitHub;
  const version = yield* Workflow.versionOf(folder);
  if (version === UNRELEASED || (yield* github.hasTag(`${tags}${version}`))) {
    yield* Workflow.setOutputs({ released: "false" });
    return;
  }
  yield* github.createTag(`${tags}${version}`, yield* Workflow.commit);
  yield* Workflow.setOutputs({ released: "true", version, "is-signed": isSigned });
});

/** What is in that folder, for a release. */
export const filesIn = Effect.fn("Release.filesIn")(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* Effect.forEach((yield* fs.readDirectory(folder)).toSorted(), (name) =>
    Effect.map(fs.readFile(path.join(folder, name)), (bytes) => ({ name, bytes })),
  );
});

/** `SHA256SUMS` of these files, as `sha256sum --check` reads it. */
export const sumsOf = Effect.fn("Release.sumsOf")(function* (
  files: ReadonlyArray<{ readonly name: string; readonly bytes: Uint8Array }>,
) {
  const digest = yield* Digest.Digest;
  const sums = yield* Effect.forEach(files, ({ name, bytes }) =>
    Effect.map(digest.digestHex(Digest.sha256, bytes), (sum) => `${sum}  ${name}\n`),
  );
  return { name: ReleaseFiles.SUMS, bytes: new TextEncoder().encode(sums.join("")) };
});

/** The files with their checksums, which come from several jobs. Those that are signed have them already. */
export const summedFilesIn = Effect.fn("Release.summedFilesIn")(function* (folder: string) {
  const files = yield* filesIn(folder);
  return files.some(({ name }) => name === ReleaseFiles.SUMS) ? files : [...files, yield* sumsOf(files)];
});

/** The notes of a release of Loft, which begin with what to download. */
export const withDownloads = Effect.fn("Release.withDownloads")(function* (tagged: string, notes: string) {
  return `${ReleaseFiles.downloadsOf(yield* Repository.page, tagged, { isSigned: true })}\n\n${notes}`;
});

/** Makes the GitHub release of a version, with its part of the changelog and the files of that folder. */
export const publish = Effect.fn("Release.publish")(function* (one: Released, version: string, folder: string) {
  const github = yield* GitHub.GitHub;
  const fs = yield* FileSystem.FileSystem;
  const changelog = yield* fs.readFileString(`${one.folder}/CHANGELOG.md`);
  const notes = changelogSection(changelog, version) ?? `Release ${version}`;
  const files = yield* one === LOFT ? summedFilesIn(folder) : filesIn(folder);
  const tagged = `${one.tags}${version}`;
  const said = one === LOFT ? yield* withDownloads(tagged, notes) : notes;
  yield* github.createRelease(tagged, said, files, one.isLatest);
});

import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as GitHub from "./GitHub.ts";
import * as ImageVersions from "./ImageVersions.ts";
import * as Release from "./Release.ts";
import * as Workflow from "./Workflow.ts";

/** The tag of the one prerelease there is, and of its image. */
const TAG = "nightly";

/** `0.2.0-nightly.20261226.c0ffee1`, for the commit that the workflow runs for. */
export const nameFor = Effect.fn("Nightly.nameFor")(function* (release: string) {
  const date = DateTime.formatIsoDateUtc(yield* DateTime.now).replaceAll("-", "");
  return `${release}-nightly.${date}.${(yield* Workflow.commit).slice(0, 7)}`;
});

/**
 * When Loft Link, or a crate beside it, was changed last, to the second, and by which commit. So it has another version only where it is another
 * program, and a computer knows of two nightlies of one day which is newer.
 */
const linkChange = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const format = ["--format=%cd.%h", "--abbrev=7", "--date=format-local:%Y%m%d%H%M%S"];
  const command = ChildProcess.make("git", ["log", "-1", ...format, "--", Release.CRATES], {
    env: { TZ: "UTC" },
    extendEnv: true,
  });
  return (yield* spawner.string(command)).trim();
});

/** By their numbers, as all names are of one form. */
const { compare } = new Intl.Collator("en", { numeric: true });
/** The commit is in no order. */
const withoutCommit = (nightly: string) => nightly.slice(0, nightly.lastIndexOf("."));

export class NightlyTooLow extends Schema.TaggedError<NightlyTooLow>()("NightlyTooLow", {
  nightly: Schema.String,
  before: Schema.String,
}) {
  override get message(): string {
    return `The nightly would be ${this.nightly}, which is below ${this.before}, and that is published`;
  }
}

/** Fails if a higher nightly than this one is published. */
export const isNext = Effect.fn("Nightly.isNext")(function* (nightly: string) {
  const github = yield* GitHub.GitHub;
  const versions = yield* Effect.catchTag(github.packageVersions, "PackageNotFound", () => Effect.succeed([]));
  const before = ImageVersions.nightlyNames(versions).find(
    (one) => compare(withoutCommit(nightly), withoutCommit(one)) < 0,
  );
  return before === undefined ? undefined : yield* new NightlyTooLow({ nightly, before });
});

/**
 * Its versions as the outputs `version`, `claude-version`, `link-version` and `microsandbox-version`, and `is-signed`: of the releases that
 * are to come, or that were last where nothing waits for one. The last two only move with the programs in `crates`.
 */
export const versions = Effect.gen(function* () {
  const next = yield* Release.next;
  const releaseOf = Effect.fnUntraced(function* (one: Release.Versioned) {
    return next(one) ?? (yield* Workflow.versionOf(one.folder));
  });
  const release = yield* releaseOf(Release.LOFT);
  const version = yield* nameFor(release);
  const change = yield* linkChange;
  yield* isNext(version);
  yield* Workflow.setOutputs({
    version,
    "is-signed": Release.isSigned,
    "claude-version": yield* nameFor(yield* releaseOf(Release.CLAUDE_AGENT)),
    "link-version": `${yield* releaseOf(Release.LINK)}-nightly.${change}`,
    "microsandbox-version": `${release}-nightly.${change}`,
  });
});

/** The two parts of the prerelease, which are replaced apart: people update a server that runs before all the rest is there. */
const PARTS = {
  server: { label: "The server and Claude Agent", moves: true },
  files: { label: "The desktop app, the single files and the documentation", moves: false },
} as const;
export type Part = keyof typeof PARTS;
/** What a Loft that updates itself asks for, and the plugins. */
const isOfServer = (name: string) => /^(?:loft-bundle-.*\.zip|bundle\.json(?:\.sig)?|.*\.loft)$/.test(name);

/** Replaces the line of a part in what the prerelease says of itself. */
export const notesWith = (part: Part, said: string) => (before: string) => {
  const lines = before.split("\n").filter((line) => Object.values(PARTS).some(({ label }) => line.startsWith(label)));
  const { label } = PARTS[part];
  return [...lines.filter((line) => !line.startsWith(label)), `${label}: ${said}`].toSorted().toReversed().join("\n");
};

/** Puts a part of this version into the prerelease, in the place of the one before. The output `is-shown` says whether GitHub let it. */
export const renew = Effect.fn("Nightly.renew")(function* (
  part: Part,
  nightly: string,
  commit: string,
  folder: string,
) {
  const github = yield* GitHub.GitHub;
  const owns = (name: string) => isOfServer(name) === (part === "server");
  const isShown = yield* github.renewPrerelease({
    tag: TAG,
    files: (yield* Release.summedFilesIn(folder)).filter(({ name }) => owns(name)),
    owns,
    notes: notesWith(part, `${nightly}, built from ${commit}.`),
    ...(PARTS[part].moves ? { moved: { commit, title: `Nightly (${nightly})` } } : {}),
  });
  yield* Workflow.setOutputs({ "is-shown": String(isShown) });
});

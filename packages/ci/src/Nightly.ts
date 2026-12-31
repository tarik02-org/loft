import * as ChildProcessUtils from "@loft/utils/ChildProcessUtils";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Image from "./Image.ts";
import * as VersionDeletion from "./VersionDeletion.ts";
import * as GitHub from "./GitHub.ts";
import * as ImageVersions from "./ImageVersions.ts";
import * as Release from "./Release.ts";
import * as Workflow from "./Workflow.ts";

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
  const git = ChildProcess.make("git", ["log", "-1", ...format, "--", Release.CRATES], {
    env: { TZ: "UTC" },
    extendEnv: true,
  });
  return (yield* spawner.spawn(git).pipe(ChildProcessUtils.checkedText(git.command), Effect.scoped)).trim();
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

export const changes = Effect.fn("Nightly.changes")(function* (cwd: string) {
  const github = yield* GitHub.GitHub;
  const [previous] = yield* github.nightlies;
  const range = previous === undefined ? "HEAD" : `refs/tags/${previous}..HEAD`;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const log = yield* spawner.spawn(
    ChildProcess.make("git", ["log", "--format=%h %s", "--abbrev=7", range, "--"], { cwd, stderr: "inherit" }),
  );
  const lines = yield* log.stdout.pipe(Stream.decodeText(), Stream.splitLines, Stream.runCollect);
  const exitCode = yield* log.exitCode;
  return exitCode === 0 ? lines : yield* ChildProcessUtils.broken("git", exitCode);
}, Effect.scoped);

export const planIn = Effect.fn("Nightly.planIn")(function* (cwd: string) {
  const lines = yield* changes(cwd);
  const build = lines.length > 0;
  const github = yield* GitHub.GitHub;
  const hasPassed =
    build &&
    (yield* github
      .hasPassedCheck(yield* Workflow.commit, "passed")
      .pipe(Effect.catchTag("GitHubError", (error) => Effect.as(Effect.logWarning(error.message), false))));
  yield* Workflow.setOutputs({
    build: String(build),
    needs_checks: String(build && !hasPassed),
  });
});

export const plan = planIn(".");

export const notes = (lines: ReadonlyArray<string>) => {
  const groups: Record<"Features" | "Fixes" | "Other", Array<string>> = { Features: [], Fixes: [], Other: [] };
  for (const line of lines) {
    const subject = line.slice(line.indexOf(" ") + 1);
    const [, kind, title] = /^(\w+)(?:\([^)]+\))?!?: (.*)$/.exec(subject) ?? [];
    const group = kind === "feat" ? "Features" : kind === "fix" ? "Fixes" : "Other";
    groups[group].push(title ?? subject);
  }
  const highlights = Object.entries(groups).flatMap(([name, subjects]) =>
    subjects.length === 0 || (name === "Other" && groups.Features.length + groups.Fixes.length > 0)
      ? []
      : [
          `### ${name}`,
          subjects
            .slice(0, 4)
            .map((title) => `- ${title}`)
            .join("\n"),
        ],
  );
  return [
    ...highlights,
    "<details><summary>Full changelog</summary>",
    lines.map((line) => `- ${line}`).join("\n"),
    "</details>",
  ].join("\n\n");
};

export const publish = Effect.fn("Nightly.publish")(function* (version: string, folder: string, images: string) {
  const lines = yield* changes(".");
  if (lines.length === 0) {
    return;
  }
  const github = yield* GitHub.GitHub;
  const tag = `${Release.LOFT.tags}${version}`;
  const draft = yield* github.draftNightly(tag, yield* Workflow.commit, notes(lines), yield* Release.filesIn(folder));
  yield* Image.join(images, [version, "nightly"]);
  yield* github.publishNightly(draft);
});

export const prune = Effect.fn("Nightly.prune")(function* (keep: number, dryRun: boolean) {
  const github = yield* GitHub.GitHub;
  for (const tag of (yield* github.nightlies).slice(keep)) {
    yield* Effect.logInfo(`${dryRun ? "would delete" : "deleting"} the release and tag ${tag}`);
    if (!dryRun) {
      yield* github.deleteRelease(tag);
    }
  }
  const before = DateTime.subtract(yield* DateTime.now, { days: 1 });
  yield* VersionDeletion.run(
    (images) =>
      Effect.succeed([
        ...ImageVersions.staleNightlies(images, keep),
        ...ImageVersions.failedCandidates(images, before),
      ]),
    { dryRun },
  );
});

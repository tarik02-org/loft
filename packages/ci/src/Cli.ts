import { LOFT_KEYS } from "@loft/domain/Signed";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Binaries from "./Binaries.ts";
import * as Desktop from "./Desktop.ts";
import * as GitHub from "./GitHub.ts";
import * as Image from "./Image.ts";
import * as ImageVersions from "./ImageVersions.ts";
import * as Night from "./Night.ts";
import * as Nightly from "./Nightly.ts";
import * as Passed from "./Passed.ts";
import * as Preview from "./Preview.ts";
import * as Registry from "./Registry.ts";
import * as Release from "./Release.ts";
import * as Server from "./Server.ts";
import * as Signing from "./Signing.ts";
import * as VersionDeletion from "./VersionDeletion.ts";

const RELEASE_FILES = "release";
const SIGNED_FILES = "signed";
/** With a file for each image that was pushed, called by its digest. */
const IMAGES = "image";

/** For the commands that look at images. Built when one runs, so the others and `--help` need no token. */
const images = Layer.mergeAll(GitHub.layer, Registry.layer);

const dryRunFlag = Flag.Boolean("dry-run").pipe(
  Flag.withDescription("List what would be deleted, the manifests of each index included, and delete nothing"),
  Flag.withDefault(false),
);

const pullRequestFlag = Flag.Int("pr").pipe(Flag.withDescription("The pull request's number"));

const publishPreview = Command.make(
  "publish-preview",
  {
    pull: pullRequestFlag,
    version: Flag.String("version"),
    commit: Flag.String("commit").pipe(Flag.withDescription("What it was built from")),
    base: Flag.String("base").pipe(Flag.withDescription("A commit of the default branch, for the tag")),
  },
  ({ base, ...tried }) => Preview.publish(tried, base, RELEASE_FILES, IMAGES),
).pipe(
  Command.withDescription("Put a preview of a pull request into an image and a prerelease, and say so in a comment"),
  Command.provide(GitHub.layer),
);

const deletePreview = Command.make("delete-preview", { pull: pullRequestFlag }, ({ pull }) =>
  Preview.remove(pull),
).pipe(
  Command.withDescription("Delete the images, the prerelease and the comment of the preview of a pull request"),
  Command.provide(images),
);

const tagImage = Command.make("tag-image", { tags: Argument.String("tag").pipe(Argument.variadic()) }, ({ tags }) =>
  Image.join(IMAGES, tags),
).pipe(Command.withDescription("Make one image of those for each kind of machine, with these tags"));

const deleteClosedPreviews = Command.make("delete-closed-previews", { dryRun: dryRunFlag }, ({ dryRun }) =>
  VersionDeletion.run(
    (versions) =>
      GitHub.GitHub.use((github) => github.openPullRequests).pipe(
        Effect.map((open) => ImageVersions.closedPreviews(versions, open)),
      ),
    { dryRun },
  ),
).pipe(
  Command.withDescription("Delete the preview images of pull requests that are no longer open"),
  Command.provide(images),
);

const pruneNightlies = Command.make(
  "prune-nightlies",
  {
    keep: Flag.Int("keep").pipe(Flag.withDescription("How many of the newest nightlies to keep"), Flag.withDefault(10)),
    dryRun: dryRunFlag,
  },
  ({ keep, dryRun }) =>
    VersionDeletion.run(
      (versions) =>
        Effect.map(DateTime.now, (now) => [
          ...ImageVersions.staleNightlies(versions, keep),
          ...ImageVersions.failedCandidates(versions, DateTime.subtract(now, { days: 1 })),
        ]),
      { dryRun },
    ),
).pipe(
  Command.withDescription(
    "Delete the nightly images (:nightly, :<version>-nightly.…) but the newest, and those that never became one",
  ),
  Command.provide(images),
);

const releaseTitle = Command.make("release-title", {}, () => Release.title).pipe(
  Command.withDescription("Name the pull request of the next release"),
);

const RELEASED = { loft: Release.LOFT, "claude-agent": Release.CLAUDE_AGENT };
const whatArgument = Argument.Literals("what", ["loft", "claude-agent"]).pipe(
  Argument.withDescription("What has the release"),
);

const followContract = Command.make("follow-contract", {}, () => Release.followContract).pipe(
  Command.withDescription("Have Claude Agent released too, if the contract of plugins has another number now"),
);

const followLink = Command.make("follow-link", {}, () => Release.followLink).pipe(
  Command.withDescription("Have Loft released too, if Loft Link gets a version"),
);

const writeLinkVersion = Command.make("write-link-version", {}, () => Release.writeLinkVersion).pipe(
  Command.withDescription("Write the version of crates/cli/package.json to where Cargo has it"),
);

const tagRelease = Command.make("tag-release", { what: whatArgument }, ({ what }) => Release.tag(RELEASED[what])).pipe(
  Command.withDescription("Tag the version that is checked out, unless it is tagged"),
  Command.provide(GitHub.layer),
);

const archiveBundle = Command.make("archive-bundle", {}, () =>
  Binaries.archiveBundle("packages/server/dist", RELEASE_FILES),
).pipe(Command.withDescription("Put the bundle beside what a Loft that updates itself reads of it"));

const archiveBinaries = Command.make("archive-binaries", {}, () =>
  Binaries.archiveBinaries("packages/server/dist", RELEASE_FILES),
).pipe(Command.withDescription("Put the binaries into archives for the release"));

const archiveDocs = Command.make("archive-docs", {}, () =>
  Binaries.archiveDocs("packages/server/dist", RELEASE_FILES),
).pipe(Command.withDescription("Put the documentation of the bundle into an archive for the release"));

const packageDesktop = Command.make(
  "package-desktop",
  { platform: Argument.Literals("platform", Desktop.PLATFORMS), version: Argument.String("version") },
  ({ platform, version }) => Desktop.make(platform, version, RELEASE_FILES),
).pipe(Command.withDescription("Make the package of the desktop app for a system, on Linux"));

const signRelease = Command.make("sign-release", {}, () => Signing.sign(RELEASE_FILES, SIGNED_FILES, LOFT_KEYS)).pipe(
  Command.withDescription(
    "Sign the files of a release, and put what is new or changed by that into a folder of its own",
  ),
);

const signPrograms = Command.make(
  "sign-programs",
  { folder: Argument.String("folder"), out: Argument.String("out") },
  ({ folder, out }) => Signing.signPrograms(folder, out, LOFT_KEYS),
).pipe(Command.withDescription("Sign the programs for computers, and put the signatures into a folder of their own"));

const lookAtKey = Command.make("look-at-key", {}, () => Signing.lookAtKey(LOFT_KEYS)).pipe(
  Command.withDescription("Say which key CI signs with, and whether Loft knows it"),
);

const publishRelease = Command.make(
  "publish-release",
  { what: whatArgument, version: Argument.String("version") },
  ({ what, version }) => Release.publish(RELEASED[what], version, RELEASE_FILES),
).pipe(
  Command.withDescription("Make the GitHub release of a version that is tagged, with the files for it"),
  Command.provide(GitHub.layer),
);

const nightlyVersion = Command.make("nightly-version", {}, () => Nightly.versions).pipe(
  Command.withDescription("Name the versions of Loft, Claude Agent and Loft Link in the nightly that is checked out"),
  Command.provide(GitHub.layer),
);

const renewNightly = Command.make(
  "renew-nightly",
  {
    part: Argument.Literals("part", ["server", "files"]).pipe(Argument.withDescription("What of it is replaced")),
    version: Argument.String("version"),
    commit: Argument.String("commit"),
  },
  ({ part, version, commit }) => Nightly.renew(part, version, commit, RELEASE_FILES),
).pipe(
  Command.withDescription("Put the server or the other files of this nightly into the prerelease that people see"),
  Command.provide(GitHub.layer),
);

const leftToDo = Command.make("left-to-do", {}, () => Passed.leftToDo).pipe(
  Command.withDescription("Say which jobs have not passed for these files yet, and whether a newer push waits"),
  Command.provide(GitHub.layer),
);

const tryServer = Command.make(
  "try-server",
  {
    program: Argument.String("program"),
    args: Argument.String("args").pipe(Argument.variadic()),
  },
  ({ program, args }) => Server.tryOut(program, args),
).pipe(Command.withDescription("Start a server of Loft, look whether it is well and has its page, and stop it"));

const tellOfNight = Command.make("tell-of-night", {}, () => Night.tell).pipe(
  Command.withDescription("Say in an issue that the slow tests failed at night"),
  Command.provide(GitHub.layer),
);

/**
 * What the workflows run, on the repository of `GITHUB_REPOSITORY` and with `GH_TOKEN`. To delete images it needs
 * `packages: write` and the Admin role on the package, `read:packages` for `--dry-run`, `contents: write` to release, and `issues: write` to tell of a night.
 */
export const command = Command.make("ci").pipe(
  Command.withDescription("Try and release Loft, and delete versions of its container image on ghcr.io"),
  Command.withSubcommands([
    tryServer,
    releaseTitle,
    followContract,
    followLink,
    writeLinkVersion,
    tagRelease,
    archiveBundle,
    archiveBinaries,
    archiveDocs,
    packageDesktop,
    signRelease,
    signPrograms,
    lookAtKey,
    publishRelease,
    nightlyVersion,
    renewNightly,
    leftToDo,
    publishPreview,
    deletePreview,
    tagImage,
    deleteClosedPreviews,
    pruneNightlies,
    tellOfNight,
  ]),
);

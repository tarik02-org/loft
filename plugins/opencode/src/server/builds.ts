import type { HarnessBuild } from "@loft/plugin/server/HarnessHome";
import { onGitHub } from "@loft/plugin/server/HarnessMaker";
import * as UrlPath from "@loft/utils/UrlPath";

/**
 * The version that all here was tried with. Its API has no promise for another one: see `docs/internals/harnesses.md`.
 */
export const VERSION = "2.6.7";
const REPOSITORY = "anomalyco/opencode";
const RELEASES = UrlPath.make`https://github.com/${UrlPath.segments(REPOSITORY)}/releases/download`;
const INSIDE = "opencode";

/** For each platform, the file of the release and its checksum, as GitHub says it. */
const BUILDS: Readonly<Record<string, readonly [file: string, sha256: string]>> = {
  "darwin-arm64": ["opencode-darwin-arm64.zip", "d9e33dc8611784f98bfdf290a43fa3cd08c6c3da81e241bea583fe09c728ce51"],
  "darwin-x64": ["opencode-darwin-x64.zip", "b13e35a091aa5660a878ec47f572665c954259de610bdcbbe8377f2a6ee9350c"],
  "linux-arm64": ["opencode-linux-arm64.tar.gz", "0dfa90d9c80b232d017b6d14432306e47ed491eb9e99efdf2a8c2b4e261ee184"],
  "linux-arm64-musl": [
    "opencode-linux-arm64-musl.tar.gz",
    "5395ecbc685f6ead39d783c8fbb9cbdd0fbbd09b6435283e1ca7cb15f96074cc",
  ],
  "linux-x64": ["opencode-linux-x64.tar.gz", "528ca8f31e1260ac12e3a1898227637fec5254fd0286f0b56dbe740b8ba87217"],
  "linux-x64-musl": [
    "opencode-linux-x64-musl.tar.gz",
    "18c3cc58bf2b81da9722d435e7af45609d194b3a504dc2cbf5806785176451a6",
  ],
};

export const buildFor = (platform: string): HarnessBuild | undefined => {
  const build = BUILDS[platform];
  return build === undefined
    ? undefined
    : { url: `${RELEASES}/v${VERSION}/${build[0]}`, from: "GitHub", sum: ["256", build[1]], inside: INSIDE };
};

export const MAKER = onGitHub({ repository: REPOSITORY, fileFor: (platform) => BUILDS[platform]?.[0], inside: INSIDE });

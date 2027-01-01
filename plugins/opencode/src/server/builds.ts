import type { HarnessBuild } from "@loft/plugin/server/HarnessHome";
import { onGitHub } from "@loft/plugin/server/HarnessMaker";
import * as UrlPath from "@loft/utils/UrlPath";

/**
 * The version that all here was tried with. Its API has no promise for another one: see `docs/internals/harnesses.md`.
 */
export const VERSION = "2.7.0";
const REPOSITORY = "anomalyco/opencode";
const RELEASES = UrlPath.make`https://github.com/${UrlPath.segments(REPOSITORY)}/releases/download`;
const INSIDE = "opencode";

/** For each platform, the file of the release and its checksum, as GitHub says it. */
const BUILDS: Readonly<Record<string, readonly [file: string, sha256: string]>> = {
  "darwin-arm64": ["opencode-darwin-arm64.zip", "241b846a3008c6b5ca091f50d9cedcfcebd21b298d51e9b83c451bb2821a055c"],
  "darwin-x64": ["opencode-darwin-x64.zip", "d6de7ff9c2d230d1db7b0ef7be6b94c586c6bf88c719b9b2c35be849b8781061"],
  "linux-arm64": ["opencode-linux-arm64.tar.gz", "15ed34ebf68256a86b808ccbd99d32e9ab654186487c06d8199acb662edb498a"],
  "linux-arm64-musl": [
    "opencode-linux-arm64-musl.tar.gz",
    "f20b75477ccf5240b260adece64540e8b597f7999ee1ff7c0eee8fa029814202",
  ],
  "linux-x64": ["opencode-linux-x64.tar.gz", "da3079ad0a80fa2c4c751ac5a14e1d6f7877f2529cbc417a039fe563e7171c60"],
  "linux-x64-musl": [
    "opencode-linux-x64-musl.tar.gz",
    "36e0e3b5ab6675c37cbbb5311b46c295526e64d3bff998725e2dffe44f352383",
  ],
};

export const buildFor = (platform: string): HarnessBuild | undefined => {
  const build = BUILDS[platform];
  return build === undefined
    ? undefined
    : { url: `${RELEASES}/v${VERSION}/${build[0]}`, from: "GitHub", sum: ["256", build[1]], inside: INSIDE };
};

export const MAKER = onGitHub({ repository: REPOSITORY, fileFor: (platform) => BUILDS[platform]?.[0], inside: INSIDE });

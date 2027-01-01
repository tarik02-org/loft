import type { HarnessBuild } from "@loft/plugin/server/HarnessHome";
import { onGitHub } from "@loft/plugin/server/HarnessMaker";
import * as UrlPath from "@loft/utils/UrlPath";

import data from "./builds.json" with { type: "json" };

/**
 * The version that all here was tried with. Its API has no promise for another one: see `docs/internals/harnesses.md`.
 */
export const VERSION = data.version;
const REPOSITORY = "anomalyco/opencode";
const RELEASES = UrlPath.make`https://github.com/${UrlPath.segments(REPOSITORY)}/releases/download`;
const INSIDE = "opencode";

const BUILDS: Readonly<Record<string, { file: string; sha256: string }>> = data.builds;

export const buildFor = (platform: string): HarnessBuild | undefined => {
  const build = BUILDS[platform];
  return build === undefined
    ? undefined
    : { url: `${RELEASES}/v${VERSION}/${build.file}`, from: "GitHub", sum: ["256", build.sha256], inside: INSIDE };
};

export const MAKER = onGitHub({
  repository: REPOSITORY,
  fileFor: (platform) => BUILDS[platform]?.file,
  inside: INSIDE,
});

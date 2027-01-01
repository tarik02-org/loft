import type { HarnessBuild } from "@loft/plugin/server/HarnessHome";
import { askMaker } from "@loft/plugin/server/HarnessMaker";
import type { HarnessMaker } from "@loft/plugin/server/HarnessMaker";
import { SetupFailed } from "@loft/plugin/server/Setup";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import data from "./builds.json" with { type: "json" };

/** The version that all here was tried with. What it is told by its own switches may change with any other. */
export const VERSION = data.version;

const INSIDE = "antigravity";

const BUILDS: Readonly<Record<string, { url: string; sha512: string }>> = data.builds;

export const buildFor = (platform: string): HarnessBuild | undefined => {
  const build = BUILDS[platform];
  return build === undefined
    ? undefined
    : { url: build.url, from: "Google", sum: ["512", build.sha512], inside: INSIDE };
};

/** Says the newest version for one platform, and no other: Google's installer asks it too. */
const NEWEST = "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests";
const NAMES: Readonly<Record<string, string>> = {
  "darwin-arm64": "darwin_arm64",
  "darwin-x64": "darwin_amd64",
  "linux-arm64": "linux_arm64",
  "linux-x64": "linux_amd64",
};
const Newest = Schema.Struct({ version: Schema.String, url: Schema.String, sha512: Schema.String });
const newestFor = (platform: string) => askMaker(`${NEWEST}/${platform}.json`, "Google", Newest);

export const MAKER: HarnessMaker = {
  newest: Effect.gen(function* () {
    const said = yield* newestFor("linux_amd64");
    return said?.version ?? (yield* new SetupFailed({ detail: "Google doesn't say which version is the newest." }));
  }),
  buildFor: Effect.fnUntraced(function* (version, platform) {
    const name = NAMES[platform];
    const said = name === undefined ? undefined : yield* newestFor(name);
    return said?.version === version
      ? { url: said.url, from: "Google", sum: ["512", said.sha512], inside: INSIDE }
      : undefined;
  }),
};

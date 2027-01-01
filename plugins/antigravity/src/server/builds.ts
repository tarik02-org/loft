import type { HarnessBuild } from "@loft/plugin/server/HarnessHome";
import { askMaker } from "@loft/plugin/server/HarnessMaker";
import type { HarnessMaker } from "@loft/plugin/server/HarnessMaker";
import { SetupFailed } from "@loft/plugin/server/Setup";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** The version that all here was tried with. What it is told by its own switches may change with any other. */
export const VERSION = "1.6.7";
const RELEASE = UrlPath.make`https://storage.googleapis.com/antigravity-public/antigravity-cli/${VERSION}-6098544143237120`;

const INSIDE = "antigravity";

/** For each platform, the file of the release and its checksum, as Google's installer has them. There is none for musl. */
const BUILDS: Readonly<Record<string, readonly [file: string, sha512: string]>> = {
  "darwin-arm64": [
    "darwin-arm/cli_mac_arm64.tar.gz",
    "09abca1355013b26cc7a711bd058c5a21318e4ba1a2f29dcef569bb3901e576088f3bcdcc30a0d680e43ce419aad9db336d89226582b897930c570ea68a75852",
  ],
  "darwin-x64": [
    "darwin-x64/cli_mac_x64.tar.gz",
    "82f23d448283f92bc55569731d0359e24e7fae4124fda866a28785f86b832ab2c68206b0227d46fdab07190d3b20f7ce9855b994ee0f98f7deaa0d7665f49144",
  ],
  "linux-arm64": [
    "linux-arm/cli_linux_arm64.tar.gz",
    "07912ba513449f8804faf28dccf258482a104121f1c661f517f61dba1518533abcccef3451ef7b0463648a7260745ef2f088964a1c2de82d9727aacbab57eddd",
  ],
  "linux-x64": [
    "linux-x64/cli_linux_x64.tar.gz",
    "2de21550d8eebf98b21e7c5bbb430dadece3dc66a1ae021cab3feeab2fe42b76fc5729f446f4d7158f645225034b78465dcbdbcda4b7cab20500744de58fba6b",
  ],
};

export const buildFor = (platform: string): HarnessBuild | undefined => {
  const build = BUILDS[platform];
  return build === undefined
    ? undefined
    : { url: `${RELEASE}/${build[0]}`, from: "Google", sum: ["512", build[1]], inside: INSIDE };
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

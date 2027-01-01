import type { HarnessBuild } from "@loft/plugin/server/HarnessHome";
import { askMaker } from "@loft/plugin/server/HarnessMaker";
import type { HarnessMaker } from "@loft/plugin/server/HarnessMaker";
import { SetupFailed } from "@loft/plugin/server/Setup";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** The version that all here was tried with. What it is told by its own switches may change with any other. */
export const VERSION = "1.6.7";
const RELEASE = UrlPath.make`https://storage.googleapis.com/antigravity-public/antigravity-cli/${VERSION}-4620199824064512`;

const INSIDE = "antigravity";

/** For each platform, the file of the release and its checksum, as Google's installer has them. There is none for musl. */
const BUILDS: Readonly<Record<string, readonly [file: string, sha512: string]>> = {
  "darwin-arm64": [
    "darwin-arm/cli_mac_arm64.tar.gz",
    "e250fdfbb7203499e66f1516668378a42695ce4500808cfc2bed571579c0f567d66fd7918c60782021685642cf4ac1ccb371f8785e5b3c69b6ea97b6b43c31e9",
  ],
  "darwin-x64": [
    "darwin-x64/cli_mac_x64.tar.gz",
    "722eef2cb110c311eda0ea161cc87234d87591f52c3af3c87f4f1c64071fd4cbcf273ac4f4670f06d2f17dfc2dfaa493c0eccf3b672d58e97453da4eddc68d3e",
  ],
  "linux-arm64": [
    "linux-arm/cli_linux_arm64.tar.gz",
    "4ccca64dd7eb8aafcc0513350f4d7f3b46c71c2a71751eca329a0c492b4c59fe627d9e741786dcba0fb02c70143747392eb1380573ce0629690868afee409265",
  ],
  "linux-x64": [
    "linux-x64/cli_linux_x64.tar.gz",
    "ec5844c3130cd78b9ccdb10ec9bf6f6ec960933b4cc3efe7c23c6a80b4635591d2a4b3cc9d8e25c5afe0b60adddca3452cbea67112bade42f09240ad5e1d3272",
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

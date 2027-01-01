import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { InvalidPin } from "./InvalidPin.ts";

export const file = "plugins/antigravity/src/server/builds.json";

const Version = Schema.String.check(Schema.isPattern(/^\d+\.\d+\.\d+$/));
const Build = Schema.Struct({ url: Schema.String, sha512: Schema.String });
const Manifest = Schema.Struct({ version: Version, ...Build.fields });
const readVersion = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Struct({ version: Version })));
const writeBuilds = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Struct({ version: Version, builds: Schema.Record(Schema.String, Build) }), { space: 2 }),
);

const googleManifest = Effect.fnUntraced(function* (platform: string) {
  const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
  const name = platform.replace("-", "_").replace("x64", "amd64");
  const response = yield* http.get(
    UrlPath.make`https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/${name}.json`,
  );
  return yield* HttpClientResponse.schemaBodyJson(Manifest)(response);
});

export const pins = Effect.fn("Antigravity.pins")(function* <E, R>(
  version: string,
  mise: string,
  manifestFor: (platform: string) => Effect.Effect<typeof Manifest.Type, E, R>,
) {
  const prefix = UrlPath.make`https://storage.googleapis.com/antigravity-public/antigravity-cli/${version}-`;
  const pin = /^"http:antigravity" = .*$/m;
  if (!pin.test(mise)) {
    return yield* new InvalidPin({ message: "No Antigravity pin in mise.ci.toml" });
  }

  const ids = new Set<string>();
  const buildFor = Effect.fnUntraced(function* (platform: string) {
    const manifest = yield* manifestFor(platform);
    const id = /^(\d+)\/[a-z0-9-]+\/[a-z0-9_]+\.tar\.gz$/.exec(manifest.url.slice(prefix.length))?.[1];
    if (
      manifest.version !== version ||
      !manifest.url.startsWith(prefix) ||
      id === undefined ||
      !/^[a-f0-9]{128}$/.test(manifest.sha512)
    ) {
      return yield* new InvalidPin({ message: `No matching Google manifest for Antigravity ${version} (${platform})` });
    }

    ids.add(id);
    return { url: manifest.url, sha512: manifest.sha512 };
  });

  const builds = yield* Effect.all({
    "darwin-arm64": buildFor("darwin-arm64"),
    "darwin-x64": buildFor("darwin-x64"),
    "linux-arm64": buildFor("linux-arm64"),
    "linux-x64": buildFor("linux-x64"),
  });
  if (ids.size !== 1) {
    return yield* new InvalidPin({ message: `Google manifests disagree on the Antigravity ${version} build ID` });
  }

  const linuxBuild = (platform: "linux-x64" | "linux-arm64") => {
    const { url, sha512 } = builds[platform];
    return `${platform} = { url = "${url}", checksum = "sha512:${sha512}" }`;
  };
  return {
    source: `${yield* writeBuilds({ version, builds })}\n`,
    mise: mise.replace(
      pin,
      `"http:antigravity" = { version = "${version}", platforms = { ${linuxBuild("linux-x64")}, ${linuxBuild("linux-arm64")} } }`,
    ),
  };
});

export const updated = Effect.fn("Antigravity.updated")(function* (source: string, mise: string) {
  const { version } = yield* readVersion(source);
  return yield* pins(version, mise, googleManifest);
});

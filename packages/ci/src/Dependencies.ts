import * as UrlPath from "@loft/utils/UrlPath";
import * as ChildProcessUtils from "@loft/utils/ChildProcessUtils";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as GitHub from "./GitHub.ts";

interface Program {
  readonly file: string;
  readonly owner: string;
  readonly repo: string;
  readonly prefix: string;
  readonly entry: RegExp;
  readonly archive: (name: string, version: string) => string;
}

export const microsandbox: Program = {
  file: "plugins/microsandbox/src/Runtime.ts",
  owner: "superradcompany",
  repo: "microsandbox",
  prefix: "v",
  entry: /"([\w-]+)": "([a-f0-9]{64})"/g,
  archive: (target) => `microsandbox-${target.replace("macos", "darwin")}.tar.gz`,
};

const opencode: Program = {
  file: "plugins/opencode/src/server/builds.ts",
  owner: "anomalyco",
  repo: "opencode",
  prefix: "v",
  entry: /"(opencode-[^"]+)",\s+"([a-f0-9]{64})"/g,
  archive: (name) => name,
};

const bitwarden: Program = {
  file: "plugins/bitwarden/src/server/Program.ts",
  owner: "bitwarden",
  repo: "clients",
  prefix: "cli-v",
  entry: /name: "([\w-]+)", sha256: "([a-f0-9]{64})"/g,
  archive: (name, version) => `bw-oss-${name}-${version}.zip`,
};

export class InvalidPin extends Schema.TaggedError<InvalidPin>()("InvalidPin", { message: Schema.String }) {}

const versionOf = (source: string) => /const VERSION = "(\d+\.\d+\.\d+)"/.exec(source)?.[1];

export const updated = Effect.fn("Dependencies.updated")(function* (program: Program, source: string) {
  const version = versionOf(source);
  const entries = [...source.matchAll(program.entry)];
  if (!version || entries.length === 0 || entries.length !== source.match(/"[a-f0-9]{64}"/g)?.length) {
    return yield* new InvalidPin({ message: `Check the version and hashes in ${program.file}` });
  }

  const github = yield* GitHub.GitHub;
  const digests = yield* github.releaseDigests(program.owner, program.repo, `${program.prefix}${version}`);

  let result = source;
  for (const [entry, name = "", hash = ""] of entries) {
    const archive = program.archive(name, version);
    const digest = digests.get(archive);
    if (!digest || !/^sha256:[a-f0-9]{64}$/.test(digest)) {
      return yield* new InvalidPin({ message: `No SHA-256 for ${archive} in ${program.repo} ${version}` });
    }
    result = result.replace(entry, entry.replace(hash, digest.slice(7)));
  }

  return { version, source: result };
});

const antigravity = "plugins/antigravity/src/server/builds.ts";
const ciTools = "mise.ci.toml";
const googleArchives = "https://storage.googleapis.com/antigravity-public/antigravity-cli";
const Manifest = Schema.Struct({ version: Schema.String, url: Schema.String, sha512: Schema.String });

const googleManifest = Effect.fnUntraced(function* (platform: string) {
  const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
  const name = platform.replace("-", "_").replace("x64", "amd64");
  const response = yield* http.get(
    UrlPath.make`https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/${name}.json`,
  );
  return yield* HttpClientResponse.schemaBodyJson(Manifest)(response);
});

export const antigravityPins = Effect.fn("Dependencies.antigravityPins")(function* <E, R>(
  source: string,
  mise: string,
  manifestFor: (platform: string) => Effect.Effect<typeof Manifest.Type, E, R>,
) {
  const version = versionOf(source);
  const release = /\$\{VERSION\}-\d+/;
  const pin = /^"http:antigravity" = .*$/m;
  const entries = [
    ...source.matchAll(/"((?:linux|darwin)-(?:x64|arm64))": \[\s*"([^"]+)",\s*"([a-f0-9]{128})",?\s*\]/g),
  ];
  if (!version || !release.test(source) || !pin.test(mise) || entries.length !== 4) {
    return yield* new InvalidPin({ message: `Check the version and hashes in ${antigravity} and ${ciTools}` });
  }

  let next = source;
  let buildId: string | undefined;
  const linux = [];
  for (const [entry, platform = "", archive = "", hash = ""] of entries) {
    const manifest = yield* manifestFor(platform);
    const prefix = `${googleArchives}/${version}-`;
    const suffix = `/${archive}`;
    const id = manifest.url.slice(prefix.length, -suffix.length);
    if (
      manifest.version !== version ||
      manifest.url !== `${prefix}${id}${suffix}` ||
      !/^\d+$/.test(id) ||
      (buildId !== undefined && id !== buildId) ||
      !/^[a-f0-9]{128}$/.test(manifest.sha512)
    ) {
      return yield* new InvalidPin({ message: `No matching Google manifest for Antigravity ${version} (${platform})` });
    }

    buildId = id;
    next = next.replace(entry, entry.replace(hash, manifest.sha512));
    if (platform.startsWith("linux-")) {
      linux.push(`${platform} = { url = "${manifest.url}", checksum = "sha512:${manifest.sha512}" }`);
    }
  }

  return {
    source: next.replace(release, `\${VERSION}-${buildId}`),
    mise: mise.replace(
      pin,
      `"http:antigravity" = { version = "${version}", platforms = { ${linux.toSorted((a, b) => b.localeCompare(a)).join(", ")} } }`,
    ),
  };
});

const Pin = Schema.Struct({ name: Schema.String, req: Schema.String });
const metadata = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      packages: Schema.Array(Schema.Struct({ name: Schema.String, dependencies: Schema.Array(Pin) })),
    }),
  ),
);
const runtime = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Struct({ version: Schema.String })));

export const checkPins = Effect.fn("Dependencies.checkPins")(function* (
  version: string,
  pins: ReadonlyArray<typeof Pin.Type>,
) {
  for (const name of ["microsandbox", "microsandbox-image", "microsandbox-protocol"]) {
    if (pins.find((pin) => pin.name === name)?.req !== `=${version}`) {
      return yield* new InvalidPin({ message: `Expected ${name} =${version} in crates/microsandbox/Cargo.toml` });
    }
  }
});

const refreshRuntime = Effect.fn("Dependencies.refreshRuntime")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  const cargo = ChildProcess.make("cargo", ["metadata", "--format-version", "1", "--no-deps", "--locked"], {
    cwd: "crates",
    stderr: "inherit",
  });
  const { packages } = yield* spawner
    .spawn(cargo)
    .pipe(ChildProcessUtils.checkedText(cargo.command), Effect.scoped, Effect.flatMap(metadata));

  const pins = packages.find((one) => one.name === "loft-microsandbox")?.dependencies ?? [];
  const next = yield* updated(microsandbox, yield* fs.readFileString(microsandbox.file));
  yield* checkPins(next.version, pins);

  const old = yield* runtime(yield* fs.readFileString("crates/microsandbox/runtime.json"));
  const notices = "crates/microsandbox/about.hbs";
  yield* fs.writeFileString(notices, (yield* fs.readFileString(notices)).replaceAll(old.version, next.version));
  yield* fs.writeFileString(microsandbox.file, next.source);

  const protocol = ChildProcess.make("pnpm", ["protocol"], ChildProcessUtils.inheritStdio);
  yield* spawner.spawn(protocol).pipe(ChildProcessUtils.checked(protocol.command), Effect.scoped);
});

export const refresh = Effect.fn("Dependencies.refresh")(function* (files: ReadonlyArray<string>) {
  const fs = yield* FileSystem.FileSystem;

  for (const program of [opencode, bitwarden]) {
    if (files.includes(program.file)) {
      const next = yield* updated(program, yield* fs.readFileString(program.file));
      if (program === opencode) {
        const mise = yield* fs.readFileString(ciTools);
        const pin = /^"github:anomalyco\/opencode" = "[^"]+"$/m;
        if (!pin.test(mise)) {
          return yield* new InvalidPin({ message: `No OpenCode pin in ${ciTools}` });
        }
        yield* fs.writeFileString(ciTools, mise.replace(pin, `"github:anomalyco/opencode" = "${next.version}"`));
      }
      yield* fs.writeFileString(program.file, next.source);
    }
  }

  if (files.includes(antigravity)) {
    const next = yield* antigravityPins(
      yield* fs.readFileString(antigravity),
      yield* fs.readFileString(ciTools),
      googleManifest,
    );
    yield* fs.writeFileString(antigravity, next.source);
    yield* fs.writeFileString(ciTools, next.mise);
  }

  const changed = files.includes(microsandbox.file) || files.includes("crates/microsandbox/Cargo.toml");
  if (changed) {
    yield* refreshRuntime();
  }

  if (changed || files.includes("crates/Cargo.lock")) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    for (const crate of ["cli", "microsandbox"]) {
      const notices = ChildProcess.make(
        "cargo",
        ["about", "generate", "--locked", "--fail", "about.hbs", "--output-file", "THIRD_PARTY_NOTICES.json"],
        { cwd: `crates/${crate}`, ...ChildProcessUtils.inheritStdio },
      );
      yield* spawner.spawn(notices).pipe(ChildProcessUtils.checked(notices.command), Effect.scoped);
    }
  }
});

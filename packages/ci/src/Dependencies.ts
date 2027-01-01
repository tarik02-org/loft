import * as ChildProcessUtils from "@loft/utils/ChildProcessUtils";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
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

export const updated = Effect.fn("Dependencies.updated")(function* (program: Program, source: string) {
  const version = /const VERSION = "(\d+\.\d+\.\d+)"/.exec(source)?.[1];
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
      yield* fs.writeFileString(program.file, next.source);
    }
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

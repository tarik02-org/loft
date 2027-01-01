import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Digest from "effect/crypto/Digest";
import * as Zip from "effect/encoding/Zip";

import { About } from "../src/binary/About.ts";
import { BundleAbout, NAME } from "../src/site/BundleAbout.ts";
import { loftVersion } from "../src/site/version.ts";
import { pack } from "./pack.ts";

// `pnpm binaries`: builds either a Node SEA or the Bun server with its workers, plugins and web files.

const decodeBundle = Schema.decodeEffect(BundleAbout);
const encodeAbout = Schema.encodeEffect(About);

/** With `none`, only what goes into them is made: the bundle in an archive. */
const targets = Config.String("SEA_TARGETS").pipe(Config.withDefault("linux-x64,linux-arm64,darwin-arm64,win-x64"));

/** The same files make the same archive. */
const mtime = DateTime.toDate(DateTime.makeUnsafe("2000-01-01T00:00:00Z"));

const bunMode = Config.schema(Schema.Literals(["sea", "bun", "bytecode", "aot"]), "BUN_MODE").pipe(
  Config.withDefault("sea"),
);
const flags = { bun: [], bytecode: ["--bytecode", "--format=esm"], aot: ["--aot", "--aot-allow-code-from-disk"] };
const wasm = ["pglite.wasm", "initdb.wasm", "pglite.data"];

class CompileFailed extends Schema.TaggedError<CompileFailed>()("CompileFailed", { exitCode: Schema.Finite }) {}

const compile = Effect.fn("compile")(function* (cwd: string, mode: keyof typeof flags) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const assets = ["../../binary/about.json", "../../binary/bundle.zip", ...wasm];
  const exitCode = yield* spawner.exitCode(
    ChildProcess.make(
      "bun",
      [
        "build",
        "--compile",
        "--compile-autoload-package-json",
        ...flags[mode],
        ...assets.map((file) => `--asset=${file}`),
        "bun.mjs",
        "--outfile",
        `../../binaries/loft-${mode}`,
      ],
      { cwd, stdout: "inherit", stderr: "inherit" },
    ),
  );
  if (exitCode !== 0) {
    return yield* new CompileFailed({ exitCode });
  }
});

const binaries = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const server = yield* path.fromFileUrl(new URL("..", import.meta.url));
  const bundle = path.join(server, "dist/loft");
  const out = path.join(server, "dist/binary");

  const mode = yield* bunMode;
  const compiled = new Set(mode === "sea" ? [] : ["server/bun.mjs", ...wasm.map((name) => `server/${name}`)]);
  const names = (yield* fs.readDirectory(bundle, { recursive: true })).toSorted();
  const archive = yield* Stream.fromIterable(names.filter((name) => !compiled.has(name))).pipe(
    Stream.filterEffect((name) => Effect.map(fs.stat(path.join(bundle, name)), ({ type }) => type === "File")),
    Stream.mapEffect((name) =>
      Effect.map(fs.readFile(path.join(bundle, name)), (bytes) => Zip.file(name, bytes, { mtime })),
    ),
    Stream.pipeThroughChannel(Zip.encode()),
    Stream.mkUint8Array,
  );
  const id = (yield* digest.digestHex(Digest.sha256, archive)).slice(0, 16);

  yield* fs.remove(out, { recursive: true, force: true });
  yield* fs.makeDirectory(out, { recursive: true });
  yield* fs.writeFile(path.join(out, "bundle.zip"), archive);
  const { built } = yield* decodeBundle(yield* fs.readFileString(path.join(bundle, NAME)));
  yield* fs.writeFileString(
    path.join(out, "about.json"),
    yield* encodeAbout({ id, version: yield* loftVersion, built }),
  );
  if (mode !== "sea") {
    return yield* compile(path.join(bundle, "server"), mode);
  }
  const systems = yield* targets;
  if (systems !== "none") {
    yield* pack(server, { SEA_TARGETS: systems });
  }
});

binaries.pipe(Effect.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)), NodeRuntime.runMain);

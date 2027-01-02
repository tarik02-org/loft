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
import * as Digest from "effect/crypto/Digest";
import * as Zip from "effect/encoding/Zip";

import { About } from "../src/binary/About.ts";
import { BundleAbout, NAME } from "../src/site/BundleAbout.ts";
import { loftVersion } from "../src/site/version.ts";
import { pack } from "./pack.ts";
import { neededOn } from "./support.ts";

// `pnpm binaries`: puts the bundle of `pnpm bundle` into one file with Node.js for each system, as `vite.config.ts` says,
// and with it the programs that Loft needs on that system at once.

const decodeBundle = Schema.decodeEffect(BundleAbout);
const encodeAbout = Schema.encodeEffect(About);

/** With `none`, only what goes into them is made: the bundle in an archive. */
const targets = Config.String("SEA_TARGETS").pipe(Config.withDefault("linux-x64,linux-arm64,darwin-arm64,win-x64"));

/** The same files make the same archive. */
const mtime = DateTime.toDate(DateTime.makeUnsafe("2000-01-01T00:00:00Z"));

const make = Effect.fn("make")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const server = yield* path.fromFileUrl(new URL("..", import.meta.url));
  const bundle = path.join(server, "dist/loft");
  const out = path.join(server, "dist/binary");

  const names = (yield* fs.readDirectory(bundle, { recursive: true })).toSorted();
  const { built } = yield* decodeBundle(yield* fs.readFileString(path.join(bundle, NAME)));
  const version = yield* loftVersion;
  /** Leaves the archive where the binary takes it from, with what else there is for a system. */
  const archive = Effect.fnUntraced(function* (more: Effect.Success<ReturnType<typeof neededOn>>) {
    const packed = yield* Stream.fromIterable(names).pipe(
      Stream.filterEffect((name) => Effect.map(fs.stat(path.join(bundle, name)), ({ type }) => type === "File")),
      Stream.mapEffect((name) =>
        Effect.map(fs.readFile(path.join(bundle, name)), (bytes) => Zip.file(name, bytes, { mtime })),
      ),
      Stream.concat(
        Stream.fromIterable(more).pipe(Stream.map(({ place, bytes }) => Zip.file(place, bytes, { mtime }))),
      ),
      Stream.pipeThroughChannel(Zip.encode()),
      Stream.mkUint8Array,
    );
    const id = (yield* digest.digestHex(Digest.sha256, packed)).slice(0, 16);
    yield* fs.writeFile(path.join(out, "bundle.zip"), packed);
    yield* fs.writeFileString(path.join(out, "about.json"), yield* encodeAbout({ id, version, built }));
  });

  yield* fs.remove(out, { recursive: true, force: true });
  yield* fs.makeDirectory(out, { recursive: true });
  const systems = yield* targets;
  if (systems === "none") {
    yield* archive([]);
    return;
  }
  const binaries = path.join(server, "dist/binaries");
  yield* fs.remove(binaries, { recursive: true, force: true });
  yield* fs.makeDirectory(binaries);
  for (const system of systems.split(",")) {
    // Node.js says `win32` where its builds for that say `win`.
    yield* archive(yield* neededOn(bundle, path.join(server, "dist/support"), system.replace(/^win-/, "win32-")));
    yield* pack(server, { SEA_TARGETS: system });
    const made = path.join(out, "made");
    yield* Effect.forEach(yield* fs.readDirectory(made), (name) =>
      fs.rename(path.join(made, name), path.join(binaries, name)),
    );
  }
});

make().pipe(Effect.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)), NodeRuntime.runMain);

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { joined, NOTICES_FILE } from "@loft/domain/Licenses";
import type { Noted } from "@loft/domain/Licenses";
import { PluginVersion } from "@loft/domain/PluginBuild";
import { buildPlugin } from "@loft/plugin-build/buildPlugin";
import { checkedOut } from "@loft/plugin-build/checkedOut";
import { decodeNotices, encodeNotices, notedIn, noticesOf } from "@loft/plugin-build/notices";
import { SHARED } from "@loft/plugin-build/shared";

import { loftVersion } from "../src/site/version.ts";
import { BundleAbout, NAME } from "../src/site/BundleAbout.ts";
import { pack } from "./pack.ts";
import { takeOut } from "./support.ts";

// `pnpm bundle`: puts all that runs Loft into `dist/loft`. The JavaScript is made by `vp pack`, as `vite.config.ts` says,
// and goes into `server`. Around it come only files that some package looks for by itself, in the place where it looks.
// docs/internals/releasing.md has them.

/** Plugins that come along as files, and what has another version for each than its own, such as that of a nightly. */
const ALONG = { claude: "CLAUDE_AGENT_VERSION" };

/** What `vite.config.ts` here and that of the app have noted of the packages in each part. */
const NOTED = [
  "server/licenses-server",
  "server/licenses-more",
  "server/licenses-pictures",
  "server/shell/licenses-shell",
  "web/licenses-web",
  "web/licenses-halves",
  "web/licenses-workers",
];

const encodeAbout = Schema.encodeSync(Schema.fromJsonString(Schema.Json));
/** Not in a checkout. */
const isVersion = Schema.is(PluginVersion);
const encodeBundle = Schema.encodeEffect(BundleAbout);

/** What each package brings along: its files by their place in it, and the folder that they go to. */
const bundle = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const server = yield* path.fromFileUrl(new URL("..", import.meta.url));
  const out = path.join(server, "dist/loft");

  const packageOf = (name: string) => fs.realPath(path.join(server, "node_modules", name));
  /** One that only another package depends on. pnpm puts it beside that. */
  const dependencyOf = Effect.fnUntraced(function* (owner: string, name: string) {
    const modules = path.join(yield* packageOf(owner), ...owner.split("/").map(() => ".."));
    return yield* fs.realPath(path.join(modules, name));
  });
  const take = Effect.fnUntraced(function* (from: string, files: ReadonlyArray<string>, to: string) {
    for (const file of files) {
      const target = path.join(out, to, file);
      yield* fs.makeDirectory(path.dirname(target), { recursive: true });
      yield* fs.copy(path.join(from, file), target);
    }
  });

  /** The terms of what no build of Loft's own notes. */
  const byHand = new Array<Noted>();
  /** Takes files of a package, and notes its terms. */
  const bring = Effect.fnUntraced(function* (from: string, files: ReadonlyArray<string>, to: string) {
    yield* take(from, files, to);
    const noted = yield* notedIn(from);
    byHand.push(noted);
    return noted;
  });

  yield* fs.remove(out, { recursive: true, force: true });
  yield* pack(server);

  yield* fs.writeFileString(
    path.join(out, NAME),
    yield* encodeBundle({
      version: yield* loftVersion,
      ...(yield* checkedOut),
      ...((yield* Config.Boolean("LOFT_IS_SIGNED").pipe(Config.withDefault(false))) ? { isSigned: true } : {}),
      migrations: (yield* fs.readDirectory(path.join(server, "src/database/migrations")))
        .filter((name) => name.endsWith(".ts"))
        .map((name) => path.basename(name, ".ts"))
        .toSorted(),
    }),
  );

  // Node looks for what plugins share by the names of its packages.
  for (const name of new Set(SHARED.map((one) => one.split("/", one.startsWith("@") ? 2 : 1).join("/")))) {
    const about = { name, type: "module", exports: { "./*": "./*.mjs" } };
    yield* fs.writeFileString(path.join(out, "server/shared", name, "package.json"), `${encodeAbout(about)}\n`);
  }
  yield* fs.makeDirectory(path.join(out, "plugins"));
  for (const [folder, variable] of Object.entries(ALONG)) {
    const said = yield* Config.option(Config.String(variable));
    const as = Option.getOrUndefined(Option.filter(said, (version) => version !== ""));
    const from = path.join(server, "../../plugins", folder);
    const { manifest, file, packages } = yield* buildPlugin(from, path.join(server, "node_modules"), as);
    byHand.push(...packages);
    yield* fs.writeFile(path.join(out, "plugins", `${manifest.id}-${manifest.version}.loft`), file);
  }
  yield* fs.makeDirectory(path.join(out, "server/plugins"));
  const version = yield* loftVersion;
  // All that are part of Loft are a file each, so that another one can take the place of any.
  const folders = (yield* fs.readDirectory(path.join(server, "../../plugins"))).filter((name) => !(name in ALONG));
  // What another branch had there leaves its `node_modules` behind.
  const own = yield* Effect.filter(folders, (name) =>
    fs.exists(path.join(server, "../../plugins", name, "package.json")),
  );
  const ofPlugins = yield* Effect.forEach(
    own,
    Effect.fnUntraced(function* (name) {
      const from = path.join(server, "../../plugins", name);
      const as = isVersion(version) ? version : undefined;
      const { manifest, file, packages } = yield* buildPlugin(from, path.join(server, "node_modules"), as);
      yield* fs.writeFile(path.join(out, "server/plugins", `${manifest.id}.loft`), file);
      return packages;
    }),
    { concurrency: 4 },
  );
  // Beside the code that opens them.
  const pglite = path.join(yield* packageOf("@electric-sql/pglite"), "dist");
  yield* take(pglite, ["pglite.wasm", "pglite.data", "initdb.wasm"], "server");
  // Pi's daemon, for this server and for all that are reached over SSH.
  yield* bring(yield* packageOf("@earendil-works/pi-env"), ["bin"], "");
  // Found by the names of their packages.
  yield* bring(
    yield* packageOf("quickjs-wasi"),
    ["package.json", "LICENSE", "quickjs.wasm", "extensions"],
    "node_modules/quickjs-wasi",
  );
  yield* bring(
    yield* packageOf("@wterm/ghostty"),
    ["package.json", "LICENSE", "wasm/ghostty-vt.wasm"],
    "node_modules/@wterm/ghostty",
  );
  yield* bring(
    yield* dependencyOf("@earendil-works/pi-durable", "@earendil-works/pi-images"),
    ["package.json", "LICENSE", "pi-images.wasm"],
    "node_modules/@earendil-works/pi-images",
  );
  yield* bring(
    yield* dependencyOf("just-bash", "sql.js"),
    ["package.json", "LICENSE", "dist/sql-wasm.js", "dist/sql-wasm.wasm"],
    "node_modules/sql.js",
  );
  const openpgp = "node_modules/openpgp";
  const terms = yield* bring(
    yield* packageOf("openpgp"),
    ["package.json", "LICENSE", "dist/node/openpgp.mjs"],
    openpgp,
  );
  // Its license is one on top of that one, and wants both texts beside it.
  const [licenses, gpl] = [path.join(server, "build/licenses"), "GPL-3.0.txt"];
  yield* take(licenses, [gpl], openpgp);
  byHand.push({
    ...terms,
    about: `Loft has it unchanged in ${openpgp}, where another version can take its place. Its source: https://github.com/openpgpjs/openpgpjs`,
    texts: [yield* fs.readFileString(path.join(licenses, gpl))],
  });
  // Python for scripts, and its worker and that of SQLite, which belong to the chunks of the shell.
  const justBash = yield* packageOf("just-bash");
  yield* take(justBash, ["vendor"], "");
  yield* take(path.join(justBash, "dist/bundle"), ["chunks/worker.js", "chunks/sqlite3-worker.js"], "server/shell");
  yield* fs.copy(path.join(server, "../web/dist"), path.join(out, "web"));
  // Those of what is in no package, as it was copied into the repository or is within a WebAssembly that comes along.
  const read = (file: string) => Effect.flatMap(fs.readFileString(file), decodeNotices);
  byHand.push(...(yield* read(path.join(server, "../..", NOTICES_FILE))));
  // The programs for people's computers and servers. Whoever builds without Rust has a Loft that gives none.
  for (const program of ["cli", "microsandbox"]) {
    const crate = path.join(server, "../../crates", program);
    const built = path.join(crate, "dist");
    if (yield* fs.exists(built)) {
      yield* take(built, yield* fs.readDirectory(built), "link");
      byHand.push(...(yield* read(path.join(crate, NOTICES_FILE))));
    }
  }
  // Who builds for no release keeps all, as there is nowhere to get them from.
  const release = yield* Config.option(Config.String("LOFT_RELEASE"));
  if (Option.isSome(release)) {
    yield* takeOut(out, path.join(server, "dist/support"), release.value);
  }
  yield* take(path.join(server, "../.."), ["LICENSE"], "");

  // The binaries have it in them, and the image is made on it.
  const license = path.join(yield* fs.realPath(process.execPath), "../../LICENSE");
  const termsOfNode = yield* Effect.catchReason(fs.readFileString(license), "PlatformError", "NotFound", () =>
    Effect.succeed(`https://github.com/nodejs/node/blob/v${process.versions.node}/LICENSE`),
  );
  const node: Noted = {
    name: "Node.js",
    version: process.versions.node,
    license: "MIT",
    about: "https://nodejs.org",
    texts: [termsOfNode],
  };

  const noted = yield* Effect.forEach(NOTED, (name) => {
    const file = path.join(out, name);
    return Effect.tap(read(file), fs.remove(file));
  });
  // What the settings show is made of the same as what is there to read beside the bundle.
  const all = joined([node, ...byHand, ...noted.flat(), ...ofPlugins.flat()]);
  yield* fs.writeFileString(path.join(out, NOTICES_FILE), encodeNotices(all));
  yield* fs.writeFileString(path.join(out, "THIRD_PARTY_NOTICES.md"), noticesOf(all));
});

bundle.pipe(Effect.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)), NodeRuntime.runMain);

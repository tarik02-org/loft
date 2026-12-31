import { FILES, isPluginPart, PluginManifest, PluginVersion, WEB_FOLDER } from "@loft/domain/PluginBuild";
import { CONTRACT_VERSION } from "@loft/plugin/contract";
import { makeLoader } from "@loft/plugin/host/loadBuild";
import { neededBy } from "@loft/plugin/host/needed";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Zip from "effect/encoding/Zip";

import { BUILT } from "./builtFiles.ts";
import { importsOf, neededWith } from "./builtImports.ts";
import { classesOf } from "./classesIn.ts";
import { NotBuilt } from "./NotBuilt.ts";
import { AT_ONCE, SHARED, SHARED_IN_APP, SHARED_MODULE } from "./shared.ts";

const encodeNames = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const encodeManifest = Schema.encodeEffect(Schema.fromJsonString(PluginManifest));
const decodePackage = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      /** One that comes with Loft has that of Loft, and in a checkout none. */
      version: Schema.optionalKey(PluginVersion),
      loft: Schema.optionalKey(Schema.Struct({ releases: PluginManifest.fields.releases })),
    }),
  ),
);
/** Of what is built from a checkout, however new it is. */
const OF_A_CHECKOUT = "0.0.0";

/** The same files make the same archive. */
const mtime = DateTime.toDate(DateTime.makeUnsafe("2000-01-01T00:00:00Z"));

const refuse = (detail: string) => new NotBuilt({ detail });

const text = (said: string) => new TextEncoder().encode(said);

const inServer = new Set(SHARED);
const isOfNode = (name: string) => name.startsWith("node:") || process.getBuiltinModule(name) !== undefined;
/** Answers with what the code only looks for as it runs, and may do without. */
const checkServer = Effect.fnUntraced(function* (code: string) {
  const left = (yield* importsOf(code)).filter(({ name }) => !inServer.has(name) && !isOfNode(name));
  const missing = left.find(({ name, isLater }) => !isLater || name.startsWith("."));
  if (missing !== undefined) {
    return yield* refuse(
      missing.name.startsWith(".")
        ? `${BUILT.server} imports ${missing.name}, and has to be one file`
        : `${BUILT.server} imports ${missing.name}, which is not in the contract of plugins: build it in`,
    );
  }
  return [...new Set(left.map(({ name }) => name))];
});

/** The import map of the page has these. All others that are shared are in the one module. */
const inPage = new Set([SHARED_MODULE, ...SHARED_IN_APP.filter((name) => !AT_ONCE.has(name))]);
const checkPart = Effect.fnUntraced(function* (file: string, code: string, files: ReadonlyMap<string, unknown>) {
  for (const { name } of yield* importsOf(code)) {
    const isThere = name.startsWith("./") ? files.has(name.slice(2)) : inPage.has(name);
    if (!isThere) {
      const why = AT_ONCE.has(name)
        ? `which the page has in ${SHARED_MODULE}: import { "${name}" as … } from "${SHARED_MODULE}"`
        : name.startsWith(".")
          ? `which is not beside it`
          : `which is not in the contract of plugins: build it in`;
      return yield* refuse(`${BUILT.web}/${file} imports ${name}, ${why}`);
    }
  }
});

/** The half in the app, from its files. */
const halfOf = Effect.fnUntraced(function* (files: ReadonlyMap<string, Uint8Array>) {
  const nameless = [...files.keys()].find((name) => !isPluginPart(name.replace(/\.map$/, "")));
  if (nameless !== undefined) {
    return yield* refuse(
      `${BUILT.web}/${nameless} needs a hash of what is in it in its name, such as plugin-1a2b3c4d.js: browsers keep it for good`,
    );
  }
  const scripts = new Map(
    [...files].flatMap(([name, bytes]) =>
      name.endsWith(".js") ? [[name, new TextDecoder().decode(bytes)] as const] : [],
    ),
  );
  yield* Effect.forEach(scripts, ([name, code]) => checkPart(name, code, files), { discard: true });
  const [entry, another] = [...scripts.keys()].filter((name) => /^plugin-[\w-]{8}\.js$/.test(name));
  if (entry === undefined || another !== undefined) {
    return yield* refuse(
      entry === undefined
        ? `${BUILT.web} has no plugin-<hash>.js, which is the one to begin with`
        : `${BUILT.web} has both ${entry} and ${another}, and only one can be the one to begin with`,
    );
  }
  return { first: yield* neededWith(entry, scripts), classes: classesOf([...scripts.values()]) };
});

/**
 * Makes the file that Loft takes from a plugin that was built, however that was done: `built` is the folder with what
 * `BUILT` names, and `folder` that of the plugin, for its `package.json` and `CHANGELOG.md`. `modules` is what it is
 * tried with, and `as` a version in the place of its own.
 */
export const packPlugin = Effect.fn("packPlugin")(function* (
  { folder, built }: { readonly folder: string; readonly built: string },
  modules: string,
  as?: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const readIfThere = Effect.fnUntraced(function* (file: string) {
    return (yield* fs.exists(file)) ? yield* fs.readFile(file) : undefined;
  });

  const server = yield* readIfThere(path.join(built, BUILT.server));
  if (server === undefined) {
    return yield* refuse(`There is no ${BUILT.server} in ${built}. Build the plugin first.`);
  }
  const looksFor = yield* checkServer(new TextDecoder().decode(server));
  const web = path.join(built, BUILT.web);
  const names = (yield* fs.exists(web)) ? (yield* fs.readDirectory(web)).toSorted() : [];
  const parts = new Map(
    yield* Effect.forEach(names, (name) =>
      Effect.map(fs.readFile(path.join(web, name)), (bytes) => [name, bytes] as const),
    ),
  );
  const half = parts.size === 0 ? undefined : yield* halfOf(parts);

  const load = yield* makeLoader(modules);
  const plugin = yield* load("tried", server);
  const { version, loft } = yield* decodePackage(yield* fs.readFileString(path.join(folder, "package.json")));
  const { id, name, description } = plugin;
  const manifest: PluginManifest = {
    id,
    name,
    description,
    version: as ?? version ?? OF_A_CHECKOUT,
    contract: CONTRACT_VERSION,
    needs: neededBy(plugin),
    ...(half === undefined ? {} : { app: { web: half.first } }),
    ...(loft?.releases === undefined ? {} : { releases: loft.releases }),
  };

  const files: ReadonlyArray<readonly [string, Uint8Array | undefined]> = [
    [FILES.manifest, text(yield* encodeManifest(manifest))],
    [FILES.server, server],
    [FILES.classes, half === undefined ? undefined : text(encodeNames(half.classes))],
    [FILES.changes, yield* readIfThere(path.join(folder, FILES.changes))],
    [FILES.notices, yield* readIfThere(path.join(built, BUILT.notices))],
    ...[...parts].map(([part, bytes]) => [`${WEB_FOLDER}${part}`, bytes] as const),
  ];
  const file = yield* Stream.fromIterable(
    files.flatMap(([at, bytes]) => (bytes === undefined ? [] : [Zip.file(at, bytes, { mtime })])),
  ).pipe(Stream.pipeThroughChannel(Zip.encode()), Stream.mkUint8Array);
  return { manifest, file, looksFor };
}, Effect.scoped);

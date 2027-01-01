import { FILES, PluginManifest, WEB_FOLDER } from "@loft/domain/PluginBuild";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Zip from "effect/encoding/Zip";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { buildInto } from "./buildPlugin.ts";
import { packPlugin } from "./packPlugin.ts";

const here = Effect.fnUntraced(function* (place: string) {
  return yield* (yield* Path.Path).fromFileUrl(new URL(place, import.meta.url));
});

const decodeManifest = Schema.decodeEffect(Schema.fromJsonString(PluginManifest));

const SERVER = `import * as Layer from "effect/Layer";
import { PluginId } from "@loft/domain/Plugin";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
var plugin = ServerPlugin.make({ id: PluginId.make("tides"), name: "Tides", description: "High water.", layer: Layer.empty });
export { plugin as default };
`;
/** As esbuild leaves them: the first takes one with it, and loads the other later. */
const WEB = {
  "plugin-72GFVRG3.js": `import{a}from"./chunk-A1B2C3D4.js";import{"react"as R}from"@loft/shared";export default{a,R,l:()=>import("./later-B3KUKSB3.js"),c:"px-3 text-sky-700"};`,
  "chunk-A1B2C3D4.js": `export var a="mt-9";`,
  "later-B3KUKSB3.js": `export var later=1;`,
};

/** Packs a plugin whose files were built by nobody that Loft knows. */
const packed = Effect.fnUntraced(
  function* ({ server = SERVER, web = {} }: { readonly server?: string; readonly web?: Record<string, string> }) {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectoryScoped();
    yield* fs.writeFileString(`${folder}/package.json`, `{ "version": "1.2.0" }`);
    yield* fs.writeFileString(`${folder}/CHANGELOG.md`, "Higher water.");
    yield* fs.makeDirectory(`${folder}/dist/web`, { recursive: true });
    yield* fs.writeFileString(`${folder}/dist/server.mjs`, server);
    yield* fs.writeFileString(`${folder}/dist/of-another-tool.txt`, "nothing of ours");
    for (const [name, code] of Object.entries(web)) {
      yield* fs.writeFileString(`${folder}/dist/web/${name}`, code);
    }
    return yield* packPlugin({ folder, built: `${folder}/dist` }, yield* here("../node_modules"));
  },
  Effect.scoped,
  Effect.provide(NodeServices.layer),
);
const refused = (files: Parameters<typeof packed>[0]) => Effect.map(Effect.flip(packed(files)), String);

const filesIn = Effect.fnUntraced(function* (file: Uint8Array) {
  const texts = new Map<string, string>();
  yield* Stream.succeed(file).pipe(
    Stream.pipeThroughChannel(Zip.decode()),
    Stream.runForEach(({ header, body }) =>
      Effect.map(Stream.mkString(Stream.decodeText(body)), (text) => texts.set(header.path, text)),
    ),
  );
  return texts;
});

it.live("packs files that something else than Vite has built, the same ones into the same file", () =>
  Effect.gen(function* () {
    const { file, looksFor } = yield* packed({ web: WEB });
    const files = yield* filesIn(file);
    const manifest = yield* decodeManifest(files.get(FILES.manifest) ?? "");
    expect(manifest).toMatchObject({ id: "tides", name: "Tides", version: "1.2.0", needs: [] });
    expect(manifest.app?.web).toEqual(["plugin-72GFVRG3.js", "chunk-A1B2C3D4.js"]);
    expect([...files.keys()].toSorted()).toEqual(
      [
        FILES.manifest,
        FILES.server,
        FILES.classes,
        FILES.changes,
        ...Object.keys(WEB).map((n) => WEB_FOLDER + n),
      ].toSorted(),
    );
    for (const name of ["px-3", "text-sky-700", "mt-9"]) {
      expect(files.get(FILES.classes)).toContain(`"${name}"`);
    }
    expect(looksFor).toEqual([]);
    expect((yield* packed({ web: WEB })).file).toEqual(file);
  }),
);

it.live("refuses what the plugin would not find in Loft, by the file and the import", () =>
  Effect.gen(function* () {
    expect(yield* refused({ server: `import "left-pad";\n${SERVER}` })).toMatch(/server\.mjs imports left-pad/);
    expect(yield* refused({ server: `import "./more.mjs";\n${SERVER}` })).toMatch(/server\.mjs imports \.\/more\.mjs/);
    const withPart = (code: string) => refused({ web: { ...WEB, "extra-abcd1234.js": code } });
    expect(yield* withPart(`import "left-pad";`)).toMatch(/web\/extra-abcd1234\.js imports left-pad/);
    expect(yield* withPart(`import("./gone-abcd1234.js");`)).toMatch(
      /extra-abcd1234\.js imports \.\/gone-abcd1234\.js/,
    );
    // The page has it, but not under this name.
    expect(yield* withPart(`import * as Effect from "effect/Effect";`)).toMatch(/effect\/Effect.*@loft\/shared/);
  }),
);

it.live("says what a library in the server's half only looks for as it runs", () =>
  Effect.gen(function* () {
    const server = `export const load = (name) => import(\`./locales/\${name}.js\`);
export const url = import.meta.url;
import "fs";
${SERVER}
export const draw = () => [import("canvas"), import("node:zlib"), import("effect/Effect")];
`;
    expect((yield* packed({ server })).looksFor).toEqual(["canvas"]);
  }),
);

it.live("says what is missing in the names of the files for the app", () =>
  Effect.gen(function* () {
    expect(yield* refused({ web: { "plugin.js": "export default 1;" } })).toMatch(/web\/plugin\.js needs a hash/);
    expect(yield* refused({ web: { "main-abcd1234.js": "export default 1;" } })).toMatch(/no plugin-<hash>\.js/);
    expect(yield* refused({ web: { ...WEB, "plugin-abcd1234.js": "export default 1;" } })).toMatch(/only one/);
  }),
);

it.live("builds with the config of Vite that is in the folder", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectoryScoped();
    yield* fs.copy(yield* here("../example"), folder, { overwrite: true });
    yield* fs.remove(`${folder}/dist`, { recursive: true, force: true });
    yield* fs.symlink(yield* here("../node_modules"), `${folder}/node_modules`);
    const loft = yield* here("./vite.ts");
    yield* fs.writeFileString(
      `${folder}/vite.config.ts`,
      `import { loft } from "${loft}";\nexport default { plugins: [loft()], define: { SPACEPORT: '"Odesa"' } };\n`,
    );
    for (const file of ["src/server/plugin.ts", "src/web/plugin.tsx"]) {
      const code = yield* fs.readFileString(`${folder}/${file}`);
      yield* fs.writeFileString(`${folder}/${file}`, code.replaceAll('name: "Launches"', "name: SPACEPORT"));
    }
    yield* buildInto(folder, `${folder}/dist`);
    const { manifest, file } = yield* packPlugin(
      { folder, built: `${folder}/dist` },
      yield* here("../node_modules"),
      "2.0.0-beta.1",
    );
    expect(manifest).toMatchObject({ name: "Odesa", version: "2.0.0-beta.1" });
    const [first = ""] = manifest.app?.web ?? [];
    const files = yield* filesIn(file);
    expect(files.get(WEB_FOLDER + first)).toContain("Odesa");
    // Seen from the folder of the plugin, so that it is the same file wherever the build was started.
    expect(files.get(FILES.server)).toContain("\n// src/server/plugin.ts\n");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

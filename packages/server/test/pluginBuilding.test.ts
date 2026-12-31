import { WEB_FOLDER, FILES } from "@loft/domain/PluginBuild";
import { buildPlugin } from "@loft/plugin-build/buildPlugin";
import { SHARED, SHARED_IN_APP, SHARED_MODULE } from "@loft/plugin-build/shared";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as Zip from "effect/encoding/Zip";
import { expect, it } from "@effect/vitest";

import { built } from "./support/kits/builtApart.ts";

/** Is less than a plugin. */
const hollow = (code: string) =>
  `${code.replace("export default", "const whole =")}\nexport default { ...whole, needs: null };`;
/** Imports what is Loft's own. */
const outside = (code: string) => `import { neededBy } from "@loft/plugin/host/runPlugins";\nneededBy;\n${code}`;

it.live("tells the author of a plugin what is not in the contract, and that it is no whole plugin", () =>
  Effect.gen(function* () {
    const failures = [yield* Effect.flip(built("1.0.0", outside)), yield* Effect.flip(built("1.0.0", hollow))];
    expect(String(failures[0])).toContain("@loft/plugin/host/runPlugins is not in the contract of plugins");
    expect(String(failures[1])).toContain("no whole plugin");
  }),
);

/** What a file has, by its names. */
const filesOf = Effect.fnUntraced(function* (file: Uint8Array) {
  const files = new Map<string, string>();
  yield* Stream.succeed(file).pipe(
    Stream.pipeThroughChannel(Zip.decode()),
    Stream.runForEach(({ header, body }) =>
      Effect.map(Stream.mkUint8Array(body), (bytes) => void files.set(header.path, new TextDecoder().decode(bytes))),
    ),
  );
  return files;
});

it.live("builds one of Loft's own with what it takes of another plugin, and says that it needs that", () =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const here = (place: string) => path.fromFileUrl(new URL(place, import.meta.url));
    const { manifest, file } = yield* buildPlugin(
      yield* here("../../../plugins/github"),
      yield* here("../node_modules"),
      "1.2.3",
    );
    expect(manifest).toMatchObject({ id: "github", version: "1.2.3", needs: ["coding"] });
    const code = (yield* filesOf(file)).get(FILES.server) ?? "";
    const taken = [...code.matchAll(/^import .* from "([^"]+)";$/gm)].map(([, name = ""]) => name);
    expect(taken.length).toBeGreaterThan(0);
    // It has the contract itself, and all else of Loft is what is shared.
    expect(taken.filter((name) => !name.startsWith("node:") && !SHARED.includes(name))).toEqual([]);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.live("builds the half in the app from what the app has itself", () =>
  Effect.gen(function* () {
    const { manifest, file } = yield* built("1.0.0");
    const files = yield* filesOf(file);
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectoryScoped();
    const inApp = [...files].filter(([name]) => name.startsWith(WEB_FOLDER));
    const parts = inApp.filter(([name]) => !name.endsWith(".map"));
    const code = parts.map(([, text]) => text).join("\n");
    const others = [...code.matchAll(/from\s*"([^."][^"]*)"/g)].map(([, name = ""]) => name);
    expect(new Set(others)).toEqual(new Set([SHARED_MODULE]));
    // `{"effect/Effect"as e,react as t}`
    const asked = [...code.matchAll(/import\s*\{([^}]*)\}\s*from\s*"@loft\/shared"/g)].flatMap(([, names = ""]) =>
      [...names.matchAll(/([^",\s]+)"?\s*as /g)].map(([, name = ""]) => name),
    );
    expect(SHARED_IN_APP).toEqual(expect.arrayContaining(asked));

    // As the app has it, with only what this one needs to be made.
    const given: Record<string, string> = {
      // Icons are made of the first two as they are loaded, and what the compiler of React writes asks for the last.
      react: "{ createContext: () => ({}), forwardRef: (drawn) => drawn, __COMPILER_RUNTIME: { c: () => [] } }",
      "@loft/plugin/web/WebPlugin": "{ make: (options) => options }",
      "@loft/plugin/web/Pages": "{ Pages: { add: (page) => page } }",
      "@loft/domain/Plugin": "{ PluginId: { make: (id) => id } }",
      "@loft/domain/SettingsPart": "{ settingsParts: (parts) => parts }",
    };
    const all = [...new Set(asked)];
    const shared = [
      ...all.map((name, at) => `const v${at} = ${given[name] ?? "{}"};`),
      `export { ${all.map((name, at) => `v${at} as "${name}"`).join(", ")} };`,
    ].join("\n");
    yield* fs.writeFileString(`${folder}/package.json`, JSON.stringify({ type: "module" }));
    yield* fs.makeDirectory(`${folder}/node_modules/${SHARED_MODULE}`, { recursive: true });
    yield* fs.writeFileString(
      `${folder}/node_modules/${SHARED_MODULE}/package.json`,
      JSON.stringify({ name: SHARED_MODULE, type: "module", exports: "./index.js" }),
    );
    yield* fs.writeFileString(`${folder}/node_modules/${SHARED_MODULE}/index.js`, shared);
    for (const [name, text] of parts) {
      yield* fs.writeFileString(`${folder}/${name.slice(WEB_FOLDER.length)}`, text);
    }
    const [first = ""] = manifest.app?.web ?? [];
    // For the traces of its errors, and nothing that a browser would look for.
    expect(files.get(`${WEB_FOLDER}${first}.map`)).toMatch(/"plugins\/[\w-]+\/src\/web\/plugin\.tsx"/);
    expect(code).not.toContain("sourceMappingURL");
    const made: unknown = yield* Effect.promise(() => import(/* @vite-ignore */ `${folder}/${first}`));
    expect(made).toMatchObject({ default: { id: "launches", layer: { at: "settings", title: "Launches" } } });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

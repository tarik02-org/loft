import * as NodeServices from "@effect/platform-node/NodeServices";
import { joined } from "@loft/domain/Licenses";
import type { Noted } from "@loft/domain/Licenses";
import react from "@vitejs/plugin-react";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type { Plugin, PluginOption } from "vite-plus";

import { BUILT } from "./builtFiles.ts";
import { contract } from "./contract.ts";
import { encodeNotices, licenses } from "./notices.ts";
import { SHARED, SHARED_IN_APP, SHARED_MODULE } from "./shared.ts";
import { sharedModule } from "./sharedModule.ts";
import { mapsFor } from "./sourceMaps.ts";
import { textOfScripts } from "./textOfScripts.ts";

/** The halves by the environments of Vite that they are built in. The one in the app is `client`, which Vite always has. */
type Environment = "server" | "client";
const ENTRIES: Readonly<Record<Environment, ReadonlyArray<string>>> = {
  server: ["src/server/plugin.ts"],
  client: ["src/web/plugin.tsx", "src/web/plugin.ts"],
};

/** What `loft()` tells others of the same build. */
export interface LoftApi {
  /** The packages whose code is built in. */
  readonly packages: () => ReadonlyArray<Noted>;
}
const NAME = "loft";
/** Of the plugins of a build, those that `loft()` gave. */
export const apiOf = (plugins: ReadonlyArray<Plugin>): LoftApi | undefined =>
  plugins.find(({ name }) => name === NAME)?.api;

/**
 * Builds a plugin for Loft: its half in the server as one file for Node, and its half in the app as modules that find
 * each other beside themselves, and what they share with the app by the import map of its page. `loft-plugin pack` makes
 * the file that Loft takes from that.
 */
export const loft = (entries: { readonly server?: string; readonly web?: string } = {}): PluginOption => {
  const noted = new Map<string, ReadonlyArray<Noted>>();
  const said = { server: entries.server, client: entries.web };
  let found: ReadonlyArray<Environment> = [];
  const main: Plugin<LoftApi> = {
    name: NAME,
    // Both halves tell the same one what is built in.
    sharedDuringBuild: true,
    api: { packages: () => [...noted.values()].flat() },
    config: ({ root = ".", build }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const folder = path.resolve(root);
        const out = path.resolve(folder, build?.outDir ?? "dist");
        const entryOf = Effect.fnUntraced(function* (name: Environment) {
          const own = said[name];
          const all = own === undefined ? ENTRIES[name] : [own];
          const there = yield* Effect.filter(all, (file) => fs.exists(path.join(folder, file)));
          return there[0] ?? own;
        });
        const [server, client] = [yield* entryOf("server"), yield* entryOf("client")];
        found = [
          ...(server === undefined ? [] : ["server" as const]),
          ...(client === undefined ? [] : ["client" as const]),
        ];
        return {
          base: "./",
          publicDir: false as const,
          builder: {},
          environments: {
            server: {
              consumer: "server" as const,
              resolve: { noExternal: true as const },
              build: {
                outDir: out,
                // Others have something there too, such as the half in the app.
                emptyOutDir: false,
                target: "node26",
                minify: false,
                rolldownOptions: {
                  // It says beside each module where that is from, which is no other place for who builds from elsewhere.
                  cwd: folder,
                  input: { server: server ?? "" },
                  output: { format: "esm" as const, entryFileNames: BUILT.server, codeSplitting: false },
                },
              },
            },
            client: {
              build: {
                outDir: path.join(out, BUILT.web),
                emptyOutDir: true,
                assetsDir: "",
                sourcemap: "hidden" as const,
                rolldownOptions: {
                  input: { plugin: client ?? "" },
                  preserveEntrySignatures: "allow-extension" as const,
                  // What is shared is read off the app's module, which does nothing.
                  treeshake: { propertyReadSideEffects: false as const },
                  output: {
                    ...mapsFor(folder, `plugins/${path.basename(folder)}`),
                    entryFileNames: "[name]-[hash:8].js",
                    chunkFileNames: "[name]-[hash:8].js",
                    assetFileNames: "[name]-[hash:8][extname]",
                    // What it cannot do without in one file, and not in one for each set of parts that share something.
                    codeSplitting: { groups: [{ name: "plugin", tags: ["$initial" as const] }] },
                  },
                },
              },
            },
          },
        };
      }).pipe(Effect.provide(NodeServices.layer), Effect.runPromise),
    buildApp: (builder) =>
      Effect.forEach(
        found.flatMap((name) => builder.environments[name] ?? []),
        (environment) => Effect.promise(() => builder.build(environment)),
        { discard: true },
      ).pipe(Effect.runPromise),
    buildStart() {
      noted.delete(this.environment.name);
    },
    writeBundle() {
      const { root, environments } = this.environment.getTopLevelConfig();
      return Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const file = path.resolve(root, environments["server"]?.build.outDir ?? "dist", BUILT.notices);
        const all = [...noted.values()].flat();
        yield* all.length === 0
          ? fs.remove(file, { force: true })
          : fs.writeFileString(file, encodeNotices(joined(all)));
      }).pipe(Effect.provide(NodeServices.layer), Effect.runPromise);
    },
  };
  const only = (environment: Environment, plugin: Plugin, more: Partial<Plugin>): Plugin =>
    Object.assign(plugin, more, { applyToEnvironment: ({ name }: { readonly name: string }) => name === environment });
  const noting = (environment: Environment) =>
    only(
      environment,
      licenses((packages) => {
        noted.set(environment, packages);
      }),
      { sharedDuringBuild: true },
    );
  return [
    main,
    textOfScripts(),
    sharedModule(),
    only("server", contract(SHARED), { enforce: "pre" }),
    only("client", contract([...SHARED_IN_APP, SHARED_MODULE]), { enforce: "pre" }),
    react({ compiler: true }),
    noting("server"),
    noting("client"),
  ];
};

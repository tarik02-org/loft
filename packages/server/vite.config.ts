import { defineConfig } from "vite-plus";

import { licensesIn } from "@loft/plugin-build/notices";
import { SHARED } from "@loft/plugin-build/shared";
import { TEXT_OF_SCRIPTS, textOfScripts } from "@loft/plugin-build/textOfScripts";

// The JavaScript of the bundle. `build/bundle.ts` runs this, and adds the files that packages look for.
// With `SEA_TARGETS`, as `linux-x64,linux-arm64`, the binaries instead: `build/binaries.ts` makes what is in them.

const OUT = "dist/loft/server";

const bundled = {
  platform: "node",
  target: "node26",
  format: "esm",
  dts: false,
  sourcemap: false,
  clean: false,
  loader: TEXT_OF_SCRIPTS,
  // Native parts are never built for Loft. Who has some tries them, and does without. `openpgp` is under the LGPL, by which
  // people may put another version of it in its place: so it stays a file of its own, which `build/bundle.ts` takes.
  // `node-liblzma` is so too, and nothing without its native part: it is left out, and the shell says that it has no `xz`.
  deps: {
    alwaysBundle: /^(?!(?:openpgp|node-liblzma)$)/,
    neverBundle: /\.node$|^(?:openpgp|node-liblzma)$/,
    onlyBundle: false,
  },
  outDir: OUT,
  outExtensions: () => ({ js: ".mjs" }),
} as const;

const plugins = [textOfScripts()];
/** And notes what others wrote that is in this part, for `build/bundle.ts`. */
const noting = (part: string) => [...plugins, licensesIn(part)];

const targets = (process.env["SEA_TARGETS"] ?? "")
  .split(",")
  .filter((target) => target !== "")
  .map((target) => {
    const [platform, arch] = target.split("-");
    if ((platform !== "linux" && platform !== "darwin" && platform !== "win") || (arch !== "x64" && arch !== "arm64")) {
      throw new Error(`SEA_TARGETS: unknown target ${target}`);
    }
    return { platform, arch, nodeVersion: process.versions.node } as const;
  });

const binaries = {
  ...bundled,
  plugins,
  entry: { launcher: "src/binary/launcher.ts" },
  outDir: "dist/binary",
  outputOptions: { codeSplitting: false },
  exe: {
    fileName: "loft",
    outDir: "dist/binaries",
    seaConfig: { assets: { "bundle.zip": "dist/binary/bundle.zip", "about.json": "dist/binary/about.json" } },
    targets,
  },
} as const;

export default defineConfig({
  pack:
    targets.length > 0
      ? binaries
      : [
          {
            ...bundled,
            plugins: noting("server"),
            entry: {
              ...(process.env["BUN_MODE"] && process.env["BUN_MODE"] !== "sea"
                ? { bun: "src/bun.ts" }
                : { server: "src/main.ts" }),
              ...Object.fromEntries(SHARED.map((name) => [`shared/${name}`, name])),
            },
            // Beside the server: some of what is in them looks for its files beside its own code.
            outputOptions: { chunkFileNames: "[name]-[hash].mjs" },
          },
          {
            ...bundled,
            plugins: noting("more"),
            entry: {
              launcher: "src/launcher.ts",
              resetPassword: "src/resetPassword.ts",
              quickJsWorker: "src/scripts/quickJsWorker.ts",
            },
          },
          {
            ...bundled,
            plugins: noting("pictures"),
            // Pi looks for it by this name.
            entry: { "node-worker": "node_modules/@earendil-works/pi-durable/dist/images/pi-images/node-worker.js" },
            outExtensions: () => ({ js: ".js" }),
          },
          {
            ...bundled,
            plugins: noting("shell"),
            // In chunks: a script loads only the programs that it runs.
            entry: { worker: "src/shell/worker.ts" },
            outDir: `${OUT}/shell`,
            outputOptions: { chunkFileNames: "chunks/[name]-[hash].mjs" },
          },
        ],
});

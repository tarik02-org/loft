import { licensesIn } from "@loft/plugin-build/notices";
import { mapsFor } from "@loft/plugin-build/sourceMaps";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

import { about } from "./build/about.ts";
import { compress } from "./build/compress.ts";
import { docs } from "./build/docs.ts";
import { firstFiles } from "./build/firstFiles.ts";
import { fingerprint } from "./build/fingerprint.ts";
import { pageScripts, planFirst } from "./build/pageScripts.ts";
import { halves } from "./build/halves.ts";
import { outlines } from "./build/outlines.ts";
import { pluginStyles } from "./build/pluginStyles.ts";
import { sources } from "./build/sources.ts";
import { withoutNode } from "./build/withoutNode.ts";
import { worker } from "./build/worker.ts";

const target = process.env["LOFT_SERVER"] ?? "http://127.0.0.1:4400";

export default defineConfig({
  plugins: [
    withoutNode(),
    tailwindcss(),
    react({ compiler: true }),
    pageScripts(),
    outlines(),
    firstFiles(),
    planFirst(),
    fingerprint(),
    about(),
    sources(),
    halves(),
    docs(),
    pluginStyles(),
    worker(),
    licensesIn("web", [new URL("node_modules/tailwindcss", import.meta.url).pathname]),
    compress(),
  ],
  // Each kind of diagram is a part of its own, which only a module can load.
  worker: { format: "es", plugins: () => [withoutNode(), licensesIn("workers")] },
  build: {
    sourcemap: "hidden",
    rolldownOptions: {
      output: mapsFor(import.meta.dirname, "packages/web"),
      // Else a part that plugins find by its name may end up in another one.
      experimental: { chunkOptimization: { mergeCommonChunks: false, avoidRedundantChunkLoads: true } },
    },
  },
  server: { host: "127.0.0.1", port: 4401, proxy: { "/api": { target, ws: true }, "/assets": { target } } },
});

import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite-plus";

import { licenses, noticesOf } from "@loft/plugin-build/notices";

import { pages, STYLE } from "./src/pages.ts";

export default defineConfig({
  // `vp run` keeps what it made, and makes it anew once a file is another one that it has read, of packages too. It reads
  // nowhere which Node.js it runs in.
  run: {
    tasks: {
      build: { command: "vp build", cache: { input: [{ auto: true }, { pattern: "mise.toml", base: "workspace" }] } },
    },
  },
  // It is served from any folder of any host.
  base: "./",
  plugins: [
    tailwindcss(),
    pages(),
    licenses(
      (noted, context) => {
        context.emitFile({ type: "asset", fileName: "licenses.txt", source: noticesOf(noted) });
      },
      [`${import.meta.dirname}/node_modules/tailwindcss`],
    ),
  ],
  build: {
    // Types are put into `dist` too.
    outDir: "dist/docs",
    assetsInlineLimit: 0,
    rolldownOptions: {
      input: "src/style.css",
      output: {
        assetFileNames: ({ names }) => (names.includes("style.css") ? STYLE : "fonts/[name][extname]"),
      },
    },
  },
});

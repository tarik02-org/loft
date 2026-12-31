import { licensesIn } from "@loft/plugin-build/notices";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

// Everything is in the bundle, so that the packaged shell needs no `node_modules`. Each part notes what others wrote in it,
// for `build/notices.ts`.
const bundled = {
  outDir: "dist/shell",
  platform: "node",
  dts: false,
  deps: { alwaysBundle: (id: string) => id !== "electron", neverBundle: /^electron$/, onlyBundle: false },
} as const;

// A preload in the sandbox is one file of CommonJS, so each is a bundle of its own.
const preload = { ...bundled, format: "cjs", clean: false, outExtensions: () => ({ js: ".cjs" }) } as const;

export default defineConfig({
  root: "pages",
  plugins: [
    tailwindcss(),
    react({ compiler: true }),
    licensesIn("pages", [new URL("node_modules/tailwindcss", import.meta.url).pathname]),
  ],
  server: { host: "127.0.0.1", port: 4497 },
  build: { outDir: "../dist/pages", emptyOutDir: true },
  pack: [
    {
      ...bundled,
      entry: ["src/main.ts"],
      plugins: [licensesIn("shell")],
      format: "esm",
      copy: ["../web/public/icon-512.png"],
      outExtensions: () => ({ js: ".js" }),
    },
    { ...preload, entry: ["src/appPreload.ts"], plugins: [licensesIn("app")] },
    { ...preload, entry: ["src/pagePreload.ts"], plugins: [licensesIn("page")] },
  ],
});

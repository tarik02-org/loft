import type { Plugin } from "vite-plus";

/**
 * Has the build fail where something in the app needs Node. Vite puts an empty module in the place of one of these, which
 * breaks only in the browser, and all of the app with it if it is on the first page.
 */
export const withoutNode = (): Plugin => ({
  name: "loft:without-node",
  enforce: "pre",
  apply: "build",
  resolveId: (id, importer) => {
    if (id.startsWith("node:")) {
      throw new Error(`${importer ?? "The app"} imports ${id}, which no browser has`);
    }
  },
});

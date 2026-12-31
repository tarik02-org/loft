import * as JsonText from "@loft/utils/JsonText";

/**
 * A script for a shell is a file of its own, which `shellcheck` reads if it is not for PowerShell, and its text for whoever imports it with
 * `{ type: "text" }`. Node does so by `--experimental-import-text`, and what bundles Loft and its plugins by this.
 */
export const TEXT_OF_SCRIPTS = { ".ps1": "text", ".sh": "text" } as const;

/**
 * The same for Vite, which runs the tests, and for what a server gives a browser to run: `*.browser.js`, which no loader
 * tells from its own code.
 */
export const textOfScripts = () => ({
  name: "loft-text-of-scripts",
  transform: {
    filter: { id: /\.(?:ps1|sh|browser\.js)$/ },
    handler: (text: string) => ({
      code: `export default ${JsonText.of(text)}`,
      map: null,
      moduleType: "js" as const,
    }),
  },
});

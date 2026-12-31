import { defineRule } from "vite-plus/lint/plugins";

import { fileOf, onImports } from "./imports.ts";

/** Libraries whose types and errors would spread, in packages that have them for one thing alone. */
const PLACES = [
  {
    sdk: "@earendil-works/pi-codemode",
    // By the makers of Pi, and needs nothing of it: a sandbox of QuickJS, and a search over tools.
    places: ["plugins/pi/", "packages/server/src/scripts/", "packages/server/test/"],
    message: "Loft runs the scripts of all engines with this, in the server's `scripts`.",
  },
  {
    sdk: "@earendil-works/",
    places: ["plugins/pi/", "packages/server/src/environments/", "packages/server/test/"],
    message:
      "Pi is one engine, behind the contract of @loft/engine, and its remote machines are behind the server's `environments`.",
  },
  {
    sdk: "@modelcontextprotocol/",
    places: [
      "packages/mcp/",
      "packages/server/test/",
      // The SDK of Claude takes Loft's tools as a server of MCP in this process.
      "plugins/claude/src/server/ToolServer.ts",
      // Programs of others are given Loft's tools as such a server too.
      "packages/plugin/src/server/HarnessTools.ts",
    ],
    message: "MCP is used through @loft/mcp, which keeps the SDK's promises, errors and types to itself.",
  },
];

export const sdkInItsPlace = defineRule({
  create(context) {
    const file = fileOf(context);
    return onImports(({ node, from }) => {
      const found = PLACES.find(({ sdk }) => from.startsWith(sdk));
      if (found !== undefined && !found.places.some((place) => file.startsWith(place))) {
        context.report({ node, message: found.message });
      }
    });
  },
});

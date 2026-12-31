import { sdkInItsPlace } from "./sdkInItsPlace.ts";
import { holds } from "./testing/holds.ts";

holds("sdk-in-its-place", sdkInItsPlace, {
  taken: [
    ["plugins/pi/src/server/a.ts", 'import { b } from "@earendil-works/pi-ai";'],
    ["packages/server/src/environments/a.ts", 'import { b } from "@earendil-works/pi-env";'],
    ["packages/server/src/scripts/a.ts", 'import { b } from "@earendil-works/pi-codemode/names";'],
    ["packages/mcp/src/a.ts", 'import { Client } from "@modelcontextprotocol/client";'],
    ["plugins/claude/src/server/ToolServer.ts", 'import { Server } from "@modelcontextprotocol/server";'],
  ],
  refused: [
    ["packages/server/src/agent/a.ts", 'import type { B } from "@earendil-works/pi-durable";'],
    ["packages/server/src/scripts/a.ts", 'import { b } from "@earendil-works/pi-env";'],
    ["packages/server/src/environments/a.ts", 'import { b } from "@earendil-works/pi-codemode";'],
    ["packages/server/src/mcp/a.ts", 'import { McpServer } from "@modelcontextprotocol/server";'],
    ["plugins/claude/src/server/a.ts", 'import type { Server } from "@modelcontextprotocol/server";'],
  ],
});

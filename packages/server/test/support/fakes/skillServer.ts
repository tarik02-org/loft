import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import { SkillsExtension, memorySkillFiles } from "@modelcontextprotocol/server/ext/skills";
import * as Effect from "effect/Effect";

import { serve } from "@loft/mcp/testing/servers";

/** An MCP server with the skills in `files`, by their paths. After a change of them, `reload` lists them anew. */
export const serveSkills = Effect.fnUntraced(function* (files: Record<string, string>) {
  const catalog = yield* Effect.promise(() => SkillsExtension.load(memorySkillFiles(files)));
  const handler = createMcpHandler(() => new McpServer({ name: "skilled", version: "1" }, { extensions: [catalog] }), {
    legacy: "reject",
    logger: {},
  });
  const url = yield* serve(() => (request) => Effect.promise(() => handler.fetch(request)));
  return { url, reload: Effect.promise(() => catalog.reload()) };
});

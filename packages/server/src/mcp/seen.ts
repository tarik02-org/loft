import * as JsonText from "@loft/utils/JsonText";
import type { McpConnection } from "@loft/mcp/McpConnection";
import type { McpTool } from "@loft/mcp/McpContent";
import * as Effect from "effect/Effect";

import type { McpSeen } from "./McpRegistry.ts";

/** What is kept of a server that never ends. */
const MAX_TOOLS = 2000;
const MAX_SCHEMA = 200_000;
const MAX_LEFT_OUT = 100;

const isTooLarge = (schema: McpTool["inputSchema"]) => JsonText.of(schema).length > MAX_SCHEMA;

/** All that is remembered of a server. */
export const seenOf = Effect.fnUntraced(function* ({ server, tools }: McpConnection) {
  const list = yield* tools;
  const kept = list.tools.filter((tool, index) => index < MAX_TOOLS && !isTooLarge(tool.inputSchema));
  return {
    title: server.name,
    version: server.version,
    instructions: server.instructions,
    tools: kept.map(
      ({
        name,
        title,
        description,
        inputSchema,
        outputSchema,
        hints: { isReadOnly, isDestructive, isIdempotent },
      }) => ({
        name,
        title,
        description,
        inputSchema,
        // Without it, it answers with its text.
        ...(outputSchema === null || isTooLarge(outputSchema) ? {} : { outputSchema }),
        hints: { isReadOnly, isDestructive, isIdempotent },
      }),
    ),
    leftOut: [
      ...list.leftOut.map(({ name }) => name),
      ...list.tools.flatMap((tool) => (kept.includes(tool) ? [] : [tool.name])),
    ].slice(0, MAX_LEFT_OUT),
  } satisfies McpSeen;
});

import type { McpServer } from "@loft/domain/McpServer";

import { queryClient } from "#/connection/client.ts";
import { KEYS } from "#/connection/keys.ts";

/**
 * What people call the MCP server that settings, rules and agents know by this name; the name itself for what is none, or
 * is gone. Whoever draws it again as a title changes asks for `useMcpServers` too.
 */
export const calledServer = (name: string): string =>
  queryClient.getQueryData<ReadonlyArray<McpServer>>(KEYS.mcpServers)?.find((one) => one.name === name)?.title ?? name;

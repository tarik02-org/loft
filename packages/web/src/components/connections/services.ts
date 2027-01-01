import type { Contributed } from "@loft/plugin/host/contributed";

import { mcpService } from "#/components/settings/connections/McpServers.tsx";
import type { Service } from "#/components/connections/service.ts";
import { pluginServices } from "#/components/connections/service.ts";

/** All that Loft can be connected with. */
export const allServices = (contributed: ReadonlyArray<Contributed>): ReadonlyArray<Service> => [
  ...pluginServices(contributed),
  mcpService,
];

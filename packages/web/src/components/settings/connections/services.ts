import type { ConnectedFor } from "@loft/plugin/web/Connections";

import { mcpService } from "#/components/settings/connections/McpServers.tsx";
import type { Service } from "#/components/settings/connections/service.ts";
import { pluginServices } from "#/components/settings/connections/service.ts";
import type { Contributed } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";

/** All that Loft can be connected with. */
export const allServices = (contributed: ReadonlyArray<Contributed>): ReadonlyArray<Service> => [
  ...pluginServices(contributed),
  mcpService,
];

/** Those for something. */
export const servicesFor = (purpose: ConnectedFor, contributed: ReadonlyArray<Contributed>): ReadonlyArray<Service> =>
  allServices(contributed).filter((service) => service.for === purpose);

export const useServicesFor = (purpose: ConnectedFor): ReadonlyArray<Service> =>
  servicesFor(purpose, usePlugins().contributed);

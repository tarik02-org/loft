import { environmentNameFrom } from "@loft/domain/Environment";
import { PluginId } from "@loft/domain/Plugin";
import type { NewEnvironmentOfProps } from "@loft/plugin/kit/NewEnvironmentOf";

import { EnvironmentDialog } from "#/components/environments/EnvironmentDialog.tsx";

/** The form of an environment that is something of a plugin, such as a host. */
export const NewEnvironmentOf = ({ page, row, name, host, zones, onClose }: NewEnvironmentOfProps) => (
  <EnvironmentDialog
    like={{
      name: environmentNameFrom(name),
      // The server says the rest of how it is reached.
      target: { _tag: "Ssh", host, follows: { page: PluginId.make(page), row } },
      zones,
    }}
    onClose={onClose}
  />
);

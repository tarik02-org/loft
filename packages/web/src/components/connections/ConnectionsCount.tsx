import { needsPerson, WELL } from "@loft/domain/ConnectionStatus";
import { useIsUsableHere } from "@loft/plugin/kit/usableHere";
import type { Connected } from "@loft/plugin/web/Connections";
import type { ReactNode } from "react";

import { KnownConnections } from "#/components/settings/connections/KnownConnections.tsx";
import { allServices } from "#/components/settings/connections/services.ts";
import { usePlugins } from "#/plugins/plugins.ts";

export const waitingFor = ({ state = WELL, waiting = 0 }: Connected) =>
  state._tag === "Off" ? 0 : Math.max(waiting, needsPerson(state) ? 1 : 0);

/** A badge uses the last known status. Opening the sidebar must not start MCP servers. */
export function ConnectionsCount({ children }: { readonly children: (count: number | undefined) => ReactNode }) {
  const services = allServices(usePlugins().contributed);
  const isUsableHere = useIsUsableHere();
  return (
    <KnownConnections services={services} isLookedAt={false}>
      {(known) => {
        const count = known
          .flatMap(({ connected }) => connected)
          .reduce((sum, item) => (isUsableHere(item.inZones) ? sum + waitingFor(item) : sum), 0);
        return children(count > 0 ? count : undefined);
      }}
    </KnownConnections>
  );
}

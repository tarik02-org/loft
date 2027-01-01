import { needsPerson, WELL } from "@loft/domain/ConnectionStatus";
import { useIsUsableHere } from "@loft/plugin/kit/usableHere";
import type { Connected } from "@loft/plugin/web/Connections";

import { connectionDot } from "#/components/frame/indicators.ts";
import { Attention } from "#/components/frame/PageIndicators.tsx";
import { KnownConnections } from "#/components/connections/KnownConnections.tsx";
import { allServices } from "#/components/connections/services.ts";
import { usePlugins } from "#/plugins/plugins.ts";

export const waitingFor = ({ state = WELL, waiting = 0 }: Connected) =>
  state._tag === "Off" ? 0 : Math.max(waiting, needsPerson(state) ? 1 : 0);

/** A badge uses the last known status. Opening the sidebar must not start MCP servers. */
export function ConnectionsMark() {
  const services = allServices(usePlugins().contributed);
  const isUsableHere = useIsUsableHere();
  return (
    <KnownConnections services={services}>
      {(known) => {
        const items = known.flatMap(({ connected }) => connected).filter((item) => isUsableHere(item.inZones));
        return <Attention tone={connectionDot(items)} />;
      }}
    </KnownConnections>
  );
}

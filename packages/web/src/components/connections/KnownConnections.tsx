import { OFF } from "@loft/domain/ConnectionStatus";
import { useIsOff } from "@loft/plugin/kit/TurnedOff";
import type { Connected, KnownConnections as Known } from "@loft/plugin/web/Connections";
import type { ReactNode } from "react";

import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import type { Service } from "#/components/connections/service.ts";

export interface KnownService extends Known {
  readonly service: Service;
  readonly connected: ReadonlyArray<Connected>;
  /** Whether the service has said what is connected. */
  readonly isKnown: boolean;
}

const NONE: ReadonlyArray<Connected> = [];
const NOTHING: Known = { connected: NONE, offered: [] };

interface KnownConnectionsProps {
  readonly services: ReadonlyArray<Service>;
  readonly inspect?: Service["for"] | "all" | undefined;
  readonly children: (known: ReadonlyArray<KnownService>) => ReactNode;
}

/** Asks each service what is connected, one within the other, as each has a component for it. */
export function KnownConnections({ services, inspect, children }: KnownConnectionsProps): ReactNode {
  const isOff = useIsOff();
  const [service, ...rest] = services;
  if (service === undefined) {
    return children([]);
  }
  const { name, plugin, Known } = service;
  /** One that is turned off does nothing, whatever its service last said of it. */
  const withOff = (one: Connected): Connected => (isOff(name, one.key) ? { ...one, state: OFF.state } : one);
  const withKnown = ({ connected, offered }: Known) => (
    <KnownConnections services={rest} inspect={inspect}>
      {(others) =>
        children([
          { service, connected: connected?.map(withOff) ?? NONE, offered, isKnown: connected !== undefined },
          ...others,
        ])
      }
    </KnownConnections>
  );
  const told = <Known isLookedAt={inspect === "all" || inspect === service.for}>{withKnown}</Known>;
  return plugin === undefined ? (
    told
  ) : (
    <PluginBoundary plugin={plugin} instead={withKnown(NOTHING)}>
      {told}
    </PluginBoundary>
  );
}

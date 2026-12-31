import { NOTHING_KNOWN, signInAgain } from "@loft/domain/ConnectionStatus";
import type { ConnectionStatus } from "@loft/domain/ConnectionStatus";
import { useConnections } from "@loft/plugin/client/known";
import { useTurnedOff } from "@loft/plugin/kit/TurnedOff";
import { useZonesOf } from "@loft/plugin/kit/ZonesField";
import type { ConnectionsKnownProps } from "@loft/plugin/web/Connections";
import * as Plural from "@loft/utils/Plural";
import { ApertureIcon } from "lucide-react";

import type { Server } from "../Browser.ts";
import { PLUGIN } from "../mention.ts";
import { useBrowsers, useServers, useServerStatuses, useUnable } from "./aperture.ts";

/** The keychain knows first that a sign-in is over. */
export function useStatusOf() {
  const { connections } = useConnections();
  const statusOf = useServerStatuses();
  const unable = useUnable();
  const { statusOf: orOff } = useTurnedOff(PLUGIN);
  return ({ id, credential }: Server): ConnectionStatus => {
    const { state, facts } = statusOf(id) ?? NOTHING_KNOWN;
    const problem = connections.find(({ ref }) => ref === credential)?.problem ?? null;
    return orOff(id, {
      state: problem !== null ? signInAgain(problem) : state._tag === "Well" && unable.includes(id) ? UNABLE : state,
      facts,
    });
  };
}

export const UNABLE = {
  _tag: "Broken",
  says: "Can't reach environments",
  why: "Its sessions don't have the feature “tunnel”, so pages can't reach ports of your environments.",
  needsPerson: true,
} as const;

const OFFERED = [{ key: "server", title: "Aperture", icon: ApertureIcon }];

export function ServersKnown({ children }: ConnectionsKnownProps) {
  const servers = useServers();
  const zonesOf = useZonesOf();
  const { browsers } = useBrowsers();
  const statusOf = useStatusOf();
  return children({
    connected: servers?.map((server) => {
      const { id, account, address, name, credential } = server;
      const count = browsers.filter(({ serverId }) => serverId === id).length;
      return {
        key: id,
        title: "Aperture",
        detail: [
          account,
          new URL(address).host,
          ...zonesOf(credential),
          ...(count === 0 ? [] : [Plural.count(count, "browser")]),
        ].join(" · "),
        inZones: credential,
        state: statusOf(server).state,
        words: `${PLUGIN}/${name} ${address}`,
      };
    }),
    offered: OFFERED,
  });
}

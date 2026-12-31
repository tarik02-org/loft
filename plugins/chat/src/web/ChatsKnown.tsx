import { needsPerson } from "@loft/domain/ConnectionStatus";
import type { ConnectionState } from "@loft/domain/ConnectionStatus";
import type { PluginId } from "@loft/domain/Plugin";
import { onlyIn, zonesInRow } from "@loft/domain/Zones";
import type { ConnectionsKnownProps } from "@loft/plugin/web/Connections";
import { useZones } from "@loft/plugin/client/known";

import type { ShownConnection } from "../contract/Chat.ts";
import { useChats } from "../client/chat.ts";
import type { ChatServiceLook } from "../contract/ChatServices.ts";

export interface OfServiceProps {
  /** The ID of its plugin, by which its connections begin. */
  readonly service: PluginId;
  readonly look: ChatServiceLook;
}

export const LINK = "Link your account";

/** Nobody is answered there yet. */
const UNLINKED: ConnectionState = { _tag: "Broken", says: LINK, why: null, needsPerson: true };

/** The bot is silent in a group until then. */
const NEW_GROUP: ConnectionState = {
  _tag: "Broken",
  says: "New group",
  why: "Choose who the bot listens to there.",
  needsPerson: true,
};

export const stateOf = ({ status: { state }, owner, newGroups }: ShownConnection): ConnectionState =>
  state._tag !== "Well" ? state : owner === null ? UNLINKED : newGroups.length > 0 ? NEW_GROUP : state;

export function useConnectionsOf(service: PluginId) {
  const { data, error } = useChats();
  return { connections: data?.filter(({ id }) => id.startsWith(`${service}:`)), error };
}

const waitingOf = ({ status: { state }, owner, newGroups }: ShownConnection): number =>
  (needsPerson(state) ? 1 : 0) + (owner === null ? 1 : newGroups.length);

export function ChatsKnown({ service, look: { name, icon }, children }: OfServiceProps & ConnectionsKnownProps) {
  const { connections } = useConnectionsOf(service);
  const detailOf = useDetailOf();
  return children({
    connected: connections?.map((one) => ({
      key: one.id,
      title: name,
      name: one.name,
      detail: [one.name, ...detailOf(one)].join(" · "),
      inZones: onlyIn(one.zoneId),
      state: stateOf(one),
      waiting: waitingOf(one),
    })),
    offered: [{ key: service, title: name, icon }],
  });
}

/** Whose account the person has there, and which zone it is in. */
export function useDetailOf() {
  const zones = useZones();
  return ({ owner, zoneId }: ShownConnection): ReadonlyArray<string> => [
    ...(owner === null ? [] : [`You are ${owner.name}`]),
    ...zonesInRow(onlyIn(zoneId), zones),
  ];
}

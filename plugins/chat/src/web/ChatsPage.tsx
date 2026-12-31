import { ConnectedThings } from "@loft/plugin/kit/ConnectedThings";
import { useTurnedOff } from "@loft/plugin/kit/TurnedOff";
import { OpenConnectionItemContext } from "@loft/plugin/web/Connections";
import { ConnectionMark } from "@loft/ui/ConnectionStatus";
import { useContext } from "react";

import { stateOf, useConnectionsOf, useDetailOf } from "./ChatsKnown.tsx";
import type { OfServiceProps } from "./ChatsKnown.tsx";

export function ChatsPage({ service, look }: OfServiceProps) {
  const { connections, error } = useConnectionsOf(service);
  const openItem = useContext(OpenConnectionItemContext);
  const detailOf = useDetailOf();
  const { isOff } = useTurnedOff(service);
  return (
    <ConnectedThings
      title={look.name}
      one="bot"
      things={connections}
      error={error}
      keyOf={({ id }) => id}
      iconOf={() => look.icon}
      nameOf={({ name }) => name}
      detail={(one) => detailOf(one).join(" · ")}
      state={(one) => <ConnectionMark state={isOff(one.id) ? { _tag: "Off" } : stateOf(one)} />}
      onOpen={({ id }) => openItem?.(id)}
    />
  );
}

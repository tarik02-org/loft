import type { ConnectionStatus, ConnectionStatuses } from "@loft/domain/ConnectionStatus";
import { useQuery } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import type { RpcClientError } from "effect/rpc/RpcClientError";

import { STATUSES } from "../statuses.ts";
import { asking } from "./ask.ts";

/** What the plugin's half in the server says of its connections, by their keys, and says anew whenever that changes. */
export function useStatuses<E>(plugin: string, statuses: () => Effect.Effect<ConnectionStatuses, E | RpcClientError>) {
  const { data } = useQuery({
    queryKey: [plugin, STATUSES],
    queryFn: asking(() => statuses()),
    staleTime: Infinity,
  });
  return (key: string): ConnectionStatus | undefined => data?.find((one) => one.key === key)?.status;
}

/** Has the service asked once while somebody looks at a connection that nothing is known of yet: `look` finds that out. */
export const useLook = <E>(plugin: string, key: string, look: () => Effect.Effect<void, E | RpcClientError>) => {
  useQuery({
    queryKey: [plugin, "looked", key],
    queryFn: asking(() => Effect.as(look(), key)),
    staleTime: Infinity,
    retry: false,
  });
};

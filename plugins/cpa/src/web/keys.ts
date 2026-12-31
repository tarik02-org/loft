import { asking } from "@loft/plugin/client/ask";
import { usePluginChange } from "@loft/plugin/client/change";
import { clientOf } from "@loft/plugin/client/OtherHalf";
import { makePluginContext } from "@loft/plugin/client/shared";
import { useQuery } from "@tanstack/react-query";
import type * as Effect from "effect/Effect";

import { CpaRpcs, PLUGIN, TOPICS } from "../CpaRpcs.ts";
import type { ManagementKey } from "../CpaRpcs.ts";

export const makeClient = clientOf(CpaRpcs, { keys: "read", save: "same", remove: "same" });
const { within, useShared: useClient } = makePluginContext<Effect.Success<typeof makeClient>>();
export { within };

export function useKeys() {
  const client = useClient();
  return useQuery({ queryKey: [PLUGIN, TOPICS.keys], queryFn: asking(() => client.keys()) });
}
export function useSaveKey() {
  const client = useClient();
  return usePluginChange(PLUGIN, (key: ManagementKey) => client.save(key));
}
export function useRemoveKey() {
  const client = useClient();
  return usePluginChange(PLUGIN, (provider: string) => client.remove({ provider }));
}

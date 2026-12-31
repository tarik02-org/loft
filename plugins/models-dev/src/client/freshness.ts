import { clientOf } from "@loft/plugin/client/OtherHalf";
import { asking } from "@loft/plugin/client/ask";
import { usePluginChange } from "@loft/plugin/client/change";
import { makePluginContext } from "@loft/plugin/client/shared";
import { useQuery } from "@tanstack/react-query";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import { ModelsDevRpcs } from "../ModelsDevRpcs.ts";
import { PLUGIN, TOPICS } from "../topics.ts";

export const makeClient = clientOf(ModelsDevRpcs);

/** What the plugin knows here, for whatever draws it. */
export class Client extends Context.Service<Client, Effect.Success<typeof makeClient>>()("models-dev/Client") {}

const { within, useShared: useClient } = makePluginContext<Client["Service"]>();
export { within };

export function useFreshness() {
  const client = useClient();
  return useQuery({
    queryKey: [PLUGIN, TOPICS.freshness],
    queryFn: asking(() => client.freshness()),
    // Which services are asked about follows from the providers, which this does not hear of.
    refetchOnMount: "always",
  });
}
export function useTurn() {
  const client = useClient();
  return usePluginChange(PLUGIN, (isOn: boolean) => client.turn({ isOn }));
}
export function useRefresh() {
  const client = useClient();
  return usePluginChange(PLUGIN, () => client.refresh());
}

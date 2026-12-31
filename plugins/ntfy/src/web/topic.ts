import { asking } from "@loft/plugin/client/ask";
import { usePluginChange } from "@loft/plugin/client/change";
import { clientOf } from "@loft/plugin/client/OtherHalf";
import { makePluginContext } from "@loft/plugin/client/shared";
import { useQuery } from "@tanstack/react-query";
import type * as Effect from "effect/Effect";

import { NtfyRpcs } from "../NtfyRpcs.ts";
import { PLUGIN, TOPICS } from "../Topic.ts";
import type { Topic } from "../Topic.ts";

export const makeClient = clientOf(NtfyRpcs, { topic: "read", save: "same", remove: "same" });
const { within, useShared: useClient } = makePluginContext<Effect.Success<typeof makeClient>>();
export { within };

export function useTopic() {
  const client = useClient();
  return useQuery({ queryKey: [PLUGIN, TOPICS.topic], queryFn: asking(() => client.topic()) });
}
export function useSaveTopic() {
  const client = useClient();
  return usePluginChange(PLUGIN, (topic: Topic) => client.save(topic));
}
export function useRemoveTopic() {
  const client = useClient();
  return usePluginChange(PLUGIN, () => client.remove());
}

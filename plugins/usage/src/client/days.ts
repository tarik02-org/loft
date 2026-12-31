import { clientOf } from "@loft/plugin/client/OtherHalf";
import { asking } from "@loft/plugin/client/ask";
import { makePluginContext } from "@loft/plugin/client/shared";
import { zoneHere } from "@loft/utils/wallClock";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import { PLUGIN, TOPICS } from "../topics.ts";
import { UsageRpcs } from "../UsageRpcs.ts";

export const makeClient = clientOf(UsageRpcs, { limits: "read", accountName: "read" });

/** What the plugin knows here, for whatever draws it. */
export class Client extends Context.Service<Client, Effect.Success<typeof makeClient>>()("usage/Client") {}

const { within, useShared: useClient } = makePluginContext<Client["Service"]>();
export { useClient, within };

/** What was spent on each of the last days up to `today`, as they are here: with the next day they are others. */
export function useDaysSpent(days: number, today: string) {
  const client = useClient();
  const timeZone = zoneHere();
  return useQuery({
    queryKey: [PLUGIN, TOPICS.days, days, today, timeZone],
    queryFn: asking(() => client.days({ days, timeZone })),
    placeholderData: keepPreviousData,
  });
}

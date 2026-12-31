import { orAway } from "@loft/plugin/client/ask";
import type { ChannelId, ChannelTells, DeviceId } from "@loft/domain/Notification";
import type * as Thread from "@loft/domain/Thread";
import { ask } from "@loft/plugin/host/ask";
import { queryOptions, useQuery } from "@tanstack/react-query";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { useChange } from "#/queries/change.ts";
import { toldBy } from "#/queries/followChanges.ts";

export const useDevices = () =>
  useQuery({ ...toldBy(KEYS.devices), queryFn: () => ask(loft["notifications.devices"]()) });

/** What was told outside of the app, and nobody has looked at. */
export const toldQuery = queryOptions({
  ...toldBy(KEYS.told),
  queryFn: () => ask(loft["notifications.told"]()),
});

/** Which server this browser takes them from. It is here before somebody presses anything: Safari waits for nothing then. */
export const usePushKey = () =>
  useQuery({ queryKey: KEYS.pushKey, queryFn: () => ask(loft["notifications.key"]()), staleTime: Infinity });

export const removeDevice = (deviceId: DeviceId) => orAway(loft["notifications.remove"]({ deviceId }));

export const useTryDevice = () =>
  useChange((deviceId: DeviceId) => loft["notifications.try"]({ deviceId }), { reads: [KEYS.devices] });

/** Ways to a person beside browsers, of the plugins that run. */
export const useChannels = () =>
  useQuery({
    ...toldBy(KEYS.channels),
    queryFn: () => ask(loft["notifications.channels"]()),
    // Whether one is set up is known to its plugin, which this does not hear of.
    refetchOnMount: "always",
  });

export const useSetChannel = () =>
  useChange(
    (channel: { readonly id: ChannelId; readonly tells: ChannelTells | null }) =>
      loft["notifications.setChannel"](channel),
    { reads: [KEYS.channels] },
  );

export const useTryChannel = () =>
  useChange((id: ChannelId) => loft["notifications.tryChannel"]({ id }), { reads: [KEYS.channels] });

/** That somebody looks at a thread. */
export const useTellSeen = () =>
  useChange((id: Thread.ThreadId) => loft["notifications.seen"]({ threadIds: [id] }), { reads: [] });

/** That somebody may be about to. */
export const useTellInSight = () =>
  useChange((id: Thread.ThreadId) => loft["notifications.inSight"]({ threadIds: [id] }), { reads: [] });

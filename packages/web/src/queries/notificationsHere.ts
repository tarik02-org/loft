import { answered } from "@loft/utils/answering";
import { KEYS } from "@loft/client/connection/keys";
import { useChange } from "@loft/client/queries/change";
import { removeDevice } from "@loft/client/queries/notifications";
import type { DeviceId } from "@loft/domain/Notification";
import { useQuery } from "@tanstack/react-query";
import * as Effect from "effect/Effect";

import { addThisBrowser, removeThisBrowser, takesPush } from "#/connection/push.ts";
import { host } from "#/host/here.ts";

// Notifications of the browser or the app that this page is in.

/** What stands in the way of notifications in this browser. It may be allowed or blocked outside of the page. */
export const usePushHere = () =>
  useQuery({ queryKey: KEYS.pushHere, queryFn: () => answered(takesPush), staleTime: 0 });

const READS = { reads: [KEYS.devices, KEYS.pushHere] };

export const useAddThisBrowser = () => useChange((key: string) => addThisBrowser(key), READS);

export const useRemoveDevice = () =>
  useChange(
    ({ id, isHere }: { readonly id: DeviceId; readonly isHere: boolean }) =>
      Effect.andThen(removeDevice(id), isHere ? removeThisBrowser : Effect.void),
    READS,
  );

/** Has the desktop app show them itself, or no more. */
export const useTurnApp = () =>
  useChange((isOn: boolean) => {
    host.notifier?.turn(isOn);
    return Promise.resolve();
  }, READS);

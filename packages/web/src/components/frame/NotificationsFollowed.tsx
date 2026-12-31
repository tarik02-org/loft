import { useFork } from "@loft/plugin/client/effects";
import { noticesOf } from "@loft/client/waking/notices";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { closeOthers, keepPush } from "#/connection/push.ts";
import { host } from "#/host/here.ts";
import { toldQuery } from "@loft/client/queries/notifications";
import { usePushHere } from "#/queries/notificationsHere.ts";

/** Keeps the notifications of this device as they should be: what was read elsewhere goes here too. */
export function NotificationsFollowed() {
  const { may, isOn = false } = usePushHere().data ?? {};
  const { data: told } = useQuery({ ...toldQuery, enabled: isOn });
  useFork(() => keepPush, []);
  useFork(
    () => (may !== "app" && isOn && told !== undefined ? closeOthers(new Set(told.map(({ tag }) => tag))) : undefined),
    [may, isOn, told],
  );
  useEffect(() => {
    if (may === "app") {
      // Until it is known what there is, the app hears nothing: what it hears first counts as told before.
      if (!isOn) {
        host.notifier?.tell(null);
      } else if (told !== undefined) {
        host.notifier?.tell(noticesOf(told));
      }
    }
  }, [may, isOn, told]);
  // Once somebody has signed out, nobody is to be told here.
  useEffect(() => () => host.notifier?.tell(null), []);
  return null;
}

import { NotificationRpcs } from "@loft/domain/NotificationRpcs";
import { Rejected } from "@loft/domain/error";
import * as Effect from "effect/Effect";

import { Caller } from "../auth/Auth.ts";
import { SignedIn } from "../http/SignedIn.ts";
import { Notifications } from "./Notifications.ts";
import { RoomTold } from "./RoomTold.ts";

const sessionHere = Effect.map(Caller, ({ identity }) => (identity?._tag === "Session" ? identity.id : undefined));

export const notificationRpcs = NotificationRpcs.middleware(SignedIn).toLayer(
  Effect.gen(function* () {
    const notifications = yield* Notifications;
    const roomTold = yield* RoomTold;
    return NotificationRpcs.of({
      "notifications.key": () => notifications.key,
      "notifications.devices": () => Effect.flatMap(sessionHere, notifications.devices),
      "notifications.add": Effect.fnUntraced(function* (device) {
        const sessionId = yield* sessionHere;
        if (sessionId === undefined) {
          return yield* new Rejected({
            reason: { _tag: "Invalid" },
            detail: "Only a signed-in browser can get notifications",
          });
        }
        return yield* notifications.add({ ...device, sessionId });
      }),
      "notifications.remove": ({ deviceId }) => notifications.remove(deviceId),
      "notifications.try": ({ deviceId }) => notifications.try(deviceId),
      "notifications.channels": () => notifications.channels,
      "notifications.setChannel": ({ id, tells }) => notifications.setChannel(id, tells),
      "notifications.tryChannel": ({ id }) => notifications.tryChannel(id),
      "notifications.seen": ({ threadIds }) => notifications.seen(threadIds),
      "notifications.inSight": ({ threadIds }) => notifications.inSight(threadIds),
      "notifications.told": () =>
        Effect.map(Effect.all([roomTold.told, notifications.told]), ([ofServers, ofThreads]) => [
          ...ofServers,
          ...ofThreads,
        ]),
    });
  }),
);

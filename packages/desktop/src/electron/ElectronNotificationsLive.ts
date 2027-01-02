import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Notification } from "electron";

import { ElectronNotifications, NotificationEvent } from "./ElectronNotifications.ts";
import type { NotificationOptions } from "./ElectronNotifications.ts";
import { makeRunning } from "./running.ts";

export const makeElectronNotifications = Effect.fn("makeElectronNotifications")(function* () {
  const run = yield* makeRunning();
  /** By their tags. One that nobody holds is forgotten by JavaScript, and is not heard any more. */
  const shown = new Map<string, Notification>();
  const close = (tag: string) => {
    shown.get(tag)?.close();
    shown.delete(tag);
  };
  // Without the shell, nobody would take them away once they do not hold any more.
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const tag of shown.keys()) {
        close(tag);
      }
    }),
  );

  const show = Effect.fnUntraced(function* ({ tag, title, body, isSilent, hear }: NotificationOptions) {
    return yield* Effect.sync(() => {
      close(tag);
      const notification = new Notification({ title, body, silent: isSilent });
      notification.on("click", () => {
        run(hear(NotificationEvent.Pressed()));
      });
      notification.on("failed", (_event, why) => {
        run(hear(NotificationEvent.Refused({ why })));
      });
      shown.set(tag, notification);
      notification.show();
    });
  });

  const closeInNotifications = Effect.fnUntraced(function* (tag: string) {
    return yield* Effect.sync(() => {
      close(tag);
    });
  });

  return ElectronNotifications.of({ show, close: closeInNotifications });
});

export const ElectronNotificationsLive = Layer.effect(ElectronNotifications, makeElectronNotifications());

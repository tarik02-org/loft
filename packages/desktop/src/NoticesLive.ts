import { noticeChanges } from "@loft/domain/noticeChanges";
import type { ShellNotification } from "@loft/domain/Shell";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import type { Server } from "./address.ts";
import { ElectronApp } from "./electron/ElectronApp.ts";
import { ElectronNotifications, NotificationEvent } from "./electron/ElectronNotifications.ts";
import { ElectronTray } from "./electron/ElectronTray.ts";
import { Notices } from "./Notices.ts";
import type { Heeding } from "./Notices.ts";

interface Known {
  readonly server: Server;
  /** What the app had last: the IDs by the tags. */
  readonly ids: ReadonlyMap<string, string>;
}

export const makeNotices = Effect.fn("makeNotices")(function* () {
  const app = yield* ElectronApp;
  const system = yield* ElectronNotifications;
  const tray = yield* ElectronTray;
  const known = yield* Ref.make<Known | undefined>(undefined);

  const show = ({ tag, title, body, path }: ShellNotification, { onPressed, onRefused }: Heeding, isSilent = false) =>
    system.show({
      tag,
      title,
      body,
      isSilent,
      hear: NotificationEvent.$match({
        Pressed: () => onPressed(path),
        Refused: ({ why }) => onRefused(why),
      }),
    });
  const end = Effect.gen(function* () {
    const before = yield* Ref.getAndSet(known, undefined);
    yield* Effect.forEach(before?.ids.keys() ?? [], system.close, { discard: true });
    yield* tray.hide;
  });

  return Notices.of({
    tell: Effect.fn("Notices.tell")(function* (server, all, heeding) {
      if ((yield* Ref.get(known))?.server !== server) {
        yield* end;
      }
      const before = yield* Ref.get(known);
      const { ids, gone, fresh } = noticeChanges(before?.ids ?? new Map(), all);
      yield* Ref.set(known, { server, ids });
      if (before === undefined) {
        // A Mac has it in the dock, also without a window.
        yield* app.isMac ? Effect.void : tray.show({ onOpen: heeding.onOpen, onQuit: app.quit });
        return;
      }
      yield* Effect.forEach(gone, system.close, { discard: true });
      for (const { one, isSilent } of fresh) {
        yield* show(one, heeding, isSilent);
      }
    }),
    show,
    end,
    areWanted: () => Ref.getUnsafe(known) !== undefined,
  });
});

export const NoticesLive = Layer.effect(Notices, makeNotices());

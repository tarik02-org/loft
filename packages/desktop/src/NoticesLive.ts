import { noticeChanges } from "@loft/domain/noticeChanges";
import type { ShellNotification } from "@loft/domain/Shell";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { Server } from "./address.ts";
import { ElectronApp } from "./electron/ElectronApp.ts";
import { ElectronNotifications, NotificationEvent } from "./electron/ElectronNotifications.ts";
import { ElectronTray } from "./electron/ElectronTray.ts";
import { Notices } from "./Notices.ts";
import type { Heeding } from "./Notices.ts";

const key = (server: Server, tag: string) => `${server}/${tag}`;

export const makeNotices = Effect.fn("makeNotices")(function* () {
  const app = yield* ElectronApp;
  const system = yield* ElectronNotifications;
  const tray = yield* ElectronTray;
  const counts = new Map<Server, number>();
  const known = new Map<Server, ReadonlyMap<string, string>>();

  const show = (
    server: Server,
    { tag, title, body, path }: ShellNotification,
    { onPressed, onRefused }: Heeding,
    isSilent = false,
  ) =>
    system.show({
      tag: key(server, tag),
      title,
      body,
      isSilent,
      hear: NotificationEvent.$match({
        Pressed: () => onPressed(path),
        Refused: ({ why }) => onRefused(why),
      }),
    });

  const close = (server: Server, tags: Iterable<string>) =>
    Effect.forEach(tags, (tag) => system.close(key(server, tag)), { discard: true });

  return Notices.of({
    tell: Effect.fn("Notices.tell")(function* (server, all, heeding) {
      const before = known.get(server);
      const { ids, gone, fresh } = noticeChanges(before ?? new Map(), all);
      known.set(server, ids);
      if (before === undefined) {
        if (!app.isMac && known.size === 1) {
          yield* tray.show({ onOpen: heeding.onOpen, onQuit: app.quit });
        }
        return;
      }
      yield* close(server, gone);
      for (const { one, isSilent } of fresh) {
        yield* show(server, one, heeding, isSilent);
      }
    }),
    show,
    unread: Effect.fnUntraced(function* (server, count) {
      if (count === 0) {
        counts.delete(server);
      } else {
        counts.set(server, count);
      }
      yield* app.showUnread([...counts.values()].reduce((total, value) => total + value, 0));
    }),
    end: Effect.fnUntraced(function* (server) {
      const before = known.get(server);
      if (before !== undefined) {
        known.delete(server);
        yield* close(server, before.keys());
        if (known.size === 0) {
          yield* tray.hide;
        }
      }
    }),
    areWanted: (server) => known.has(server),
  });
});

export const NoticesLive = Layer.effect(Notices, makeNotices());

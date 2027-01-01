import type { SessionId } from "@loft/domain/Auth";
import { DeviceId, MANY } from "@loft/domain/Notification";
import type { ChannelId } from "@loft/domain/Notification";
import { usesChannel } from "@loft/domain/NotificationChoice";
import type { ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { NotificationStore } from "./NotificationStore.ts";
import type { ChannelSending, StoredChannel, StoredKey, StoredTold, Target } from "./NotificationStore.ts";

interface Notice {
  readonly notedAt: number;
  readonly waitsUntil: number;
  readonly isSeen: boolean;
}
interface DeviceRow extends Target {
  readonly sessionId: SessionId;
  readonly userAgent: string;
  readonly addedAt: number;
  readonly toldAt: number | null;
}
interface SendRow {
  readonly id: string;
  readonly deviceId: DeviceId;
  readonly tag: string;
  readonly toldId: string;
  readonly isQuiet: boolean;
  readonly tries: number;
  readonly nextAt: number;
  /** Until when a server has it; nothing if none does. */
  readonly busyUntil: number | undefined;
}

interface ChannelSendRow extends Omit<ChannelSending, "tells" | "isOver"> {
  /** Nothing while there is nothing to do for as long as it holds. */
  readonly nextAt: number | undefined;
  readonly busyUntil: number | undefined;
}

/** What other tables know, and what is told by them. */
export interface NotificationTables {
  readonly threads: ReadonlyMap<ThreadId, { readonly parentId?: ThreadId }>;
  /** Until when each is signed in. */
  readonly sessions: ReadonlyMap<SessionId, number>;
  readonly notices: Map<ThreadId, Notice>;
  readonly sends: Map<string, SendRow>;
}
/** Notes that something may be to tell of a thread, as the database does by itself where a thread or a request changes. */
export const noteIn = ({ notices }: Pick<NotificationTables, "notices">, id: ThreadId) =>
  Effect.map(Clock.currentTimeMillis, (now) => {
    notices.set(id, { notedAt: now, waitsUntil: 0, isSeen: false });
  });

const now = Clock.currentTimeMillis;
const byId = (one: { readonly id: string }, other: { readonly id: string }) => (one.id < other.id ? -1 : 1);

const targetOf = ({ id, endpoint, p256dh, auth, origin }: DeviceRow): Target => ({
  id,
  endpoint,
  p256dh,
  auth,
  origin,
});
const dueAt = ({ isSeen, notedAt, waitsUntil }: Notice, grace: number) =>
  isSeen ? notedAt : Math.max(notedAt + grace, waitsUntil);
/** How long until the first of these; nothing if there is none. */
const until = (times: ReadonlyArray<number>) =>
  Effect.map(now, (at) => (times.length === 0 ? undefined : Math.max(0, Math.min(...times) - at)));

/** `NotificationStore` in memory, for these threads and sessions. */
export const notificationStoreTest = ({ threads, sessions, notices, sends }: NotificationTables) => {
  const isKnown = (id: ThreadId) => (threads.has(id) ? Effect.void : Effect.die(new Error("There is no such thread")));
  const familyOf = (ids: ReadonlyArray<ThreadId>) =>
    [...threads].filter(([id, { parentId }]) => ids.some((one) => one === id || one === parentId)).map(([id]) => id);
  /** What is on its way, unless something newer has taken its place. */
  const same = ({ id, toldId }: Pick<SendRow, "id" | "toldId">) => {
    const send = sends.get(id);
    return send?.toldId === toldId ? send : undefined;
  };

  return Layer.sync(NotificationStore, () => {
    let key: StoredKey | undefined;
    const devices = new Map<DeviceId, DeviceRow>();
    const told = new Map<ThreadId, StoredTold>();
    const channels = new Map<ChannelId, StoredChannel>();
    const channelSends = new Map<string, ChannelSendRow>();

    const standing = () =>
      [...told.values()]
        .filter(({ isOver }) => !isOver)
        .toSorted((one, other) => other.toldAt - one.toldAt || byId(one, other));
    const isOver = ({ tag, toldId }: Pick<SendRow, "tag" | "toldId">) =>
      !standing().some((one) => (tag === MANY ? one.isMany : one.id === toldId));
    /** From when on a channel has something to do there; nothing if it has not. */
    const dueOnChannel = (send: ChannelSendRow) => {
      const { nextAt = isOver(send) ? 0 : undefined, busyUntil = 0 } = send;
      return nextAt === undefined ? undefined : Math.max(nextAt, busyUntil);
    };
    const keyOf = ({ channel, tag }: Pick<ChannelSendRow, "channel" | "tag">) => `${channel} ${tag}`;
    const ofChannels = (ids: ReadonlyArray<ChannelId>) =>
      [...channelSends.values()].flatMap((send) => {
        const due = ids.includes(send.channel) ? dueOnChannel(send) : undefined;
        return due === undefined ? [] : [{ send, due }];
      });
    /** Has these told no more, and with that nothing on its way that no news stand behind. */
    const endAll = (ended: ReadonlyArray<StoredTold>, how: Partial<StoredTold>) => {
      for (const one of ended) {
        told.set(one.threadId, { ...one, ...how });
      }
      if (ended.length === 0) {
        return;
      }
      for (const send of sends.values()) {
        if (isOver(send)) {
          sends.delete(send.id);
        }
      }
      for (const [at, send] of channelSends) {
        if (send.mark === null && isOver(send)) {
          channelSends.delete(at);
        }
      }
    };
    const forget = (isIt: (device: DeviceRow) => boolean) => {
      for (const device of devices.values()) {
        if (isIt(device)) {
          devices.delete(device.id);
        }
      }
      for (const { id, deviceId } of sends.values()) {
        if (!devices.has(deviceId)) {
          sends.delete(id);
        }
      }
    };

    return {
      all: Effect.sync(() => ({
        told: [...told.values()],
        devices: [...devices.values()].map(targetOf),
        keys: key === undefined ? [] : [key],
        notices: [...notices].map(([id, { isSeen }]) => ({ id, isSeen })),
        sends: [...sends.values()],
        channels: [...channels.values()],
        channelSends: [...channelSends.values()],
      })),

      key: Effect.sync(() => key),
      addKey: (made) =>
        Effect.sync(() => {
          key ??= made;
        }),
      dropKey: (dropped) =>
        Effect.sync(() => {
          if (key?.public === dropped.public) {
            key = undefined;
            forget(() => true);
          }
        }),

      devices: (here) =>
        Effect.map(now, (at) =>
          [...devices.values()]
            .toSorted((one, other) => other.addedAt - one.addedAt || byId(one, other))
            .map(({ id, userAgent, sessionId, addedAt, toldAt }) => ({
              id,
              userAgent,
              isHere: sessionId === here,
              hasExpired: (sessions.get(sessionId) ?? 0) <= at,
              addedAt,
              toldAt,
            })),
        ),
      device: (id) =>
        Effect.sync(() => {
          const found = devices.get(id);
          return found === undefined ? undefined : targetOf(found);
        }),
      addDevice: ({ address, userAgent, origin, sessionId, isNew }) =>
        Effect.map(now, (at) => {
          const before = [...devices.values()].find(({ endpoint }) => endpoint === address.endpoint);
          if (!isNew && before === undefined) {
            return false;
          }
          forget((device) => device.sessionId === sessionId && device !== before);
          const { id = DeviceId.make(crypto.randomUUID()), addedAt = at, toldAt = null } = before ?? {};
          devices.set(id, { id, ...address, origin, sessionId, userAgent, addedAt, toldAt });
          return true;
        }),
      removeDevice: (id) => Effect.sync(() => forget((device) => device.id === id)),

      noticed: (grace, most) =>
        Effect.map(now, (at) =>
          [...notices]
            .filter(([, notice]) => dueAt(notice, grace) <= at)
            .toSorted(([, one], [, other]) => one.notedAt - other.notedAt)
            .slice(0, most)
            .map(([id]) => id),
        ),
      untilNotice: (grace) => Effect.suspend(() => until([...notices.values()].map((notice) => dueAt(notice, grace)))),
      takeNotice: (id, grace) =>
        Effect.map(now, (at) => {
          const notice = notices.get(id);
          if (notice === undefined || dueAt(notice, grace) > at) {
            return undefined;
          }
          notices.delete(id);
          return { isSeen: notice.isSeen };
        }),
      putOff: Effect.fnUntraced(function* (id, wait) {
        yield* isKnown(id);
        const at = yield* now;
        if (!notices.has(id)) {
          notices.set(id, { notedAt: at, waitsUntil: at + wait, isSeen: false });
        }
      }),
      wait: (ids, wait) =>
        Effect.sync(() => {
          for (const id of familyOf(ids)) {
            const notice = notices.get(id);
            if (notice?.isSeen === false) {
              notices.set(id, { ...notice, waitsUntil: Math.max(notice.waitsUntil, notice.notedAt + wait) });
            }
          }
        }),
      see: (ids) =>
        Effect.sync(() => {
          const family = familyOf(ids);
          for (const id of family) {
            const notice = notices.get(id);
            if (notice !== undefined) {
              notices.set(id, { ...notice, isSeen: true });
            }
          }
          const seen = standing().filter(({ threadId }) => family.includes(threadId));
          endAll(seen, { isOver: true });
        }),

      told: (id) => Effect.sync(() => told.get(id)),
      tell: Effect.fnUntraced(function* (threadId, { kind, about, title, body, path }, { isMany, isSeen }) {
        yield* isKnown(threadId);
        const id = crypto.randomUUID();
        const toldAt = Math.max(told.get(threadId)?.toldAt ?? 0, isSeen ? 0 : yield* now);
        told.set(threadId, { threadId, id, kind, about, title, body, path, toldAt, isOver: isSeen, isMany });
        return id;
      }),
      end: (id) =>
        Effect.sync(() => {
          const last = told.get(id);
          if (last !== undefined && !(last.isOver && last.about === "")) {
            endAll([last], { isOver: true, about: "" });
          }
        }),
      lately: (id, within) =>
        Effect.map(now, (at) => {
          const others = [...told.values()].filter(({ threadId, toldAt }) => threadId !== id && toldAt > at - within);
          return { count: others.length, many: others.filter(({ isMany }) => isMany).length };
        }),
      recent: (within) => Effect.map(now, (at) => [...told.values()].filter(({ toldAt }) => toldAt > at - within)),
      standing: Effect.sync(standing),

      queue: ({ tag, toldId, isQuiet, kind, channels: active = "all", individual }) =>
        Effect.map(now, (at) => {
          for (const { id: channel, tells } of channels.values()) {
            if (usesChannel(active, channel) && (tells === "all" || tells === kind)) {
              const single = individual?.channels.includes(channel) === true;
              const sendKey = { channel, tag: single ? individual.threadId : tag };
              const { mark = null, busyUntil } = channelSends.get(keyOf(sendKey)) ?? {};
              const send = { ...sendKey, toldId, isQuiet: isQuiet && !single, mark, tries: 0, nextAt: at, busyUntil };
              channelSends.set(keyOf(send), send);
            }
          }
          for (const deviceId of devices.keys()) {
            const before = [...sends.values()].find((send) => send.deviceId === deviceId && send.tag === tag);
            const id = before?.id ?? crypto.randomUUID();
            sends.set(id, { id, deviceId, tag, toldId, isQuiet, tries: 0, nextAt: at, busyUntil: undefined });
          }
        }),
      claim: (most, busy) =>
        Effect.map(now, (at) =>
          [...sends.values()]
            .filter(({ nextAt, busyUntil = 0 }) => Math.max(nextAt, busyUntil) <= at)
            .toSorted((one, other) => one.nextAt - other.nextAt)
            .slice(0, most)
            .flatMap((send) => {
              const device = devices.get(send.deviceId);
              const taken = { ...send, tries: send.tries + 1, busyUntil: at + busy };
              sends.set(send.id, taken);
              const { id, tag, toldId, isQuiet, tries } = taken;
              return device === undefined ? [] : [{ id, tag, toldId, isQuiet, tries, device: targetOf(device) }];
            }),
        ),
      untilSending: Effect.suspend(() =>
        until([...sends.values()].map(({ nextAt, busyUntil = 0 }) => Math.max(nextAt, busyUntil))),
      ),
      settle: (sending) =>
        Effect.sync(() => {
          if (same(sending) !== undefined) {
            sends.delete(sending.id);
          }
        }),
      tryLater: (sending, wait) =>
        Effect.map(now, (at) => {
          const send = same(sending);
          if (send !== undefined) {
            sends.set(send.id, { ...send, busyUntil: undefined, nextAt: at + wait });
          }
        }),
      reached: (id) =>
        Effect.map(now, (at) => {
          const device = devices.get(id);
          if (device !== undefined) {
            devices.set(id, { ...device, toldAt: at });
          }
        }),

      channels: Effect.sync(() => [...channels.values()].toSorted(byId)),
      setChannel: (id, tells) =>
        Effect.sync(() => {
          if (tells !== null) {
            channels.set(id, { id, tells, toldAt: channels.get(id)?.toldAt ?? null });
            return;
          }
          channels.delete(id);
          for (const [at, { channel }] of channelSends) {
            if (channel === id) {
              channelSends.delete(at);
            }
          }
        }),
      claimForChannels: (ids, most, busy) =>
        Effect.map(now, (at) =>
          ofChannels(ids)
            .filter(({ due }) => due <= at)
            .slice(0, most)
            .flatMap(({ send }) => {
              const tells = channels.get(send.channel)?.tells;
              const taken = { ...send, tries: send.tries + 1, busyUntil: at + busy };
              channelSends.set(keyOf(send), taken);
              const { channel, tag, toldId, isQuiet, mark, tries } = taken;
              return tells === undefined
                ? []
                : [{ channel, tag, toldId, isQuiet, mark, tries, tells, isOver: isOver(send) }];
            }),
        ),
      untilChannels: (ids) => Effect.suspend(() => until(ofChannels(ids).map(({ due }) => due))),
      settleOnChannel: (sending, mark) =>
        Effect.sync(() => {
          const send = channelSends.get(keyOf(sending));
          if (send === undefined) {
            return;
          }
          const nextAt = send.toldId === sending.toldId ? undefined : send.nextAt;
          channelSends.set(keyOf(send), { ...send, mark, nextAt, tries: 0, busyUntil: undefined });
          if (mark === null && nextAt === undefined) {
            channelSends.delete(keyOf(send));
          }
        }),
      tryChannelLater: (sending, wait) =>
        Effect.map(now, (at) => {
          const send = channelSends.get(keyOf(sending));
          if (send !== undefined) {
            const nextAt = send.toldId === sending.toldId ? at + wait : send.nextAt;
            channelSends.set(keyOf(send), { ...send, nextAt, busyUntil: undefined });
          }
        }),
      reachedByChannel: (id) =>
        Effect.map(now, (at) => {
          const channel = channels.get(id);
          if (channel !== undefined) {
            channels.set(id, { ...channel, toldAt: at });
          }
        }),
    };
  });
};

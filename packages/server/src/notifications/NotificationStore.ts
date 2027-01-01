import type { Stored } from "@loft/database/Store";
import { ChannelId, ChannelTells, DeviceId } from "@loft/domain/Notification";
import type { Device, PushAddress } from "@loft/domain/Notification";
import type { ActiveChannels } from "@loft/domain/NotificationChoice";
import { NotificationKind } from "@loft/domain/NotificationChoice";
import { ThreadId } from "@loft/domain/Thread";
import type { SessionId } from "@loft/domain/Auth";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

export const StoredKey = Schema.Struct({ public: Schema.String, sealed: Schema.Uint8Array });
export type StoredKey = typeof StoredKey.Type;

/** Where to send, and by whom that is said to be. */
export const Target = Schema.Struct({
  id: DeviceId,
  endpoint: Schema.String,
  p256dh: Schema.String,
  auth: Schema.String,
  origin: Schema.String,
});
export type Target = typeof Target.Type;

export interface NewDevice {
  readonly address: PushAddress;
  readonly userAgent: string;
  readonly origin: string;
  readonly sessionId: SessionId;
  /** Without it, only what is known of a device is brought up to date. */
  readonly isNew: boolean;
}

/** What is to be told of a thread. */
export interface ToTell {
  readonly kind: NotificationKind;
  /** What it is about, so that the same is not told again: see `isCovered`. */
  readonly about: string;
  readonly title: string;
  readonly body: string;
  readonly path: string;
}

export const StoredTold = Schema.Struct({
  threadId: ThreadId,
  id: Schema.String,
  kind: NotificationKind,
  about: Schema.String,
  title: Schema.String,
  body: Schema.String,
  path: Schema.String,
  toldAt: Schema.Finite,
  isOver: Schema.Boolean,
  isMany: Schema.Boolean,
});
export type StoredTold = typeof StoredTold.Type;

/** A hint that there may be something to tell of a thread. */
export const StoredNotice = Schema.Struct({ id: ThreadId, isSeen: Schema.Boolean });
export type StoredNotice = typeof StoredNotice.Type;

/** Something on its way to a device. */
export const StoredSend = Schema.Struct({
  id: Schema.String,
  tag: Schema.String,
  toldId: Schema.String,
  isQuiet: Schema.Boolean,
  tries: Schema.Int,
});
export type StoredSend = typeof StoredSend.Type;
/** The same, once a server has taken it on. `tries` counts this one too. */
export const Sending = Schema.Struct({ ...StoredSend.fields, device: Target });
export type Sending = typeof Sending.Type;

export const StoredChannel = Schema.Struct({
  id: ChannelId,
  tells: ChannelTells,
  toldAt: Schema.NullOr(Schema.Finite),
});
export type StoredChannel = typeof StoredChannel.Type;

/** What a channel has told, or is to tell. */
export const StoredChannelSend = Schema.Struct({
  channel: ChannelId,
  tag: Schema.String,
  toldId: Schema.String,
  isQuiet: Schema.Boolean,
  /** What the plugin finds it by where it was told. */
  mark: Schema.NullOr(Schema.String),
  tries: Schema.Int,
});
/** The same, once a server has taken it on. */
export const ChannelSending = Schema.Struct({
  ...StoredChannelSend.fields,
  tells: ChannelTells,
  /** The person has seen it, or it does not hold any more. */
  isOver: Schema.Boolean,
});
export type ChannelSending = typeof ChannelSending.Type;

/** The tables of `migrations/0001/notifications.ts`. All times are the database's, as several servers go by them. */
export class NotificationStore extends Context.Service<
  NotificationStore,
  {
    /** Every row, with those that are broken. */
    readonly all: Stored<{
      readonly told: ReadonlyArray<StoredTold>;
      readonly devices: ReadonlyArray<Target>;
      readonly keys: ReadonlyArray<StoredKey>;
      readonly notices: ReadonlyArray<StoredNotice>;
      readonly sends: ReadonlyArray<StoredSend>;
      readonly channels: ReadonlyArray<StoredChannel>;
      readonly channelSends: ReadonlyArray<typeof StoredChannelSend.Type>;
    }>;

    readonly key: Stored<StoredKey | undefined>;
    /** Without effect if there is one: another server was first. */
    readonly addKey: (key: StoredKey) => Stored<void>;
    /** Forgets one that does not open any more, and with it all devices, which take nothing from another one. */
    readonly dropKey: (key: StoredKey) => Stored<void>;

    /** The newest first. */
    readonly devices: (here: SessionId | undefined) => Stored<ReadonlyArray<Device>>;
    readonly device: (id: DeviceId) => Stored<Target | undefined>;
    /** One for each address, and for each session. Answers whether it is there now. */
    readonly addDevice: (device: NewDevice) => Stored<boolean>;
    readonly removeDevice: (id: DeviceId) => Stored<void>;

    /** Threads to look at, those that wait longest first. `grace` is how long a hint waits for others. */
    readonly noticed: (grace: number, most: number) => Stored<ReadonlyArray<ThreadId>>;
    /** How long until the next one is due; nothing if there is none. */
    readonly untilNotice: (grace: number) => Stored<number | undefined>;
    /** Takes the hint of a thread, if it is due and no other server has it. */
    readonly takeNotice: (id: ThreadId, grace: number) => Stored<{ readonly isSeen: boolean } | undefined>;
    /** Has the thread looked at again after so long. */
    readonly putOff: (id: ThreadId, wait: number) => Stored<void>;
    /** Has what there is to say of these and their subagents wait so long for somebody who is there. */
    readonly wait: (ids: ReadonlyArray<ThreadId>, wait: number) => Stored<void>;
    /** Somebody looks at these, and so at their subagents: what was told is over, and what was not is not told. */
    readonly see: (ids: ReadonlyArray<ThreadId>) => Stored<void>;

    /** What was told of a thread last. */
    readonly told: (id: ThreadId) => Stored<StoredTold | undefined>;
    /** Has it as told, or, with `isSeen`, as what nobody has to be told. Answers with its ID. */
    readonly tell: (
      id: ThreadId,
      told: ToTell,
      how: { readonly isMany: boolean; readonly isSeen: boolean },
    ) => Stored<string>;
    /** What was told does not hold any more. The same is told anew if it does again. */
    readonly end: (id: ThreadId) => Stored<void>;
    /** Of how many other threads something was told lately, and whether that was of many together. */
    readonly lately: (id: ThreadId, within: number) => Stored<{ readonly count: number; readonly many: number }>;
    readonly recent: (within: number) => Stored<ReadonlyArray<StoredTold>>;
    /** What holds of what was told, the newest first. */
    readonly standing: Stored<ReadonlyArray<StoredTold>>;

    /** Replaces any pending news with this tag on all devices and selected channels that tell of this kind. */
    readonly queue: (
      sending: Pick<Sending, "tag" | "toldId" | "isQuiet"> &
        Pick<StoredTold, "kind"> & {
          readonly channels?: ActiveChannels;
          readonly individual?: { readonly threadId: ThreadId; readonly channels: ReadonlyArray<ChannelId> };
        },
    ) => Stored<void>;
    /** Takes on what is due, for so long. */
    readonly claim: (most: number, busy: number) => Stored<ReadonlyArray<Sending>>;
    readonly untilSending: Stored<number | undefined>;
    /** Lets go of one that is not to be tried again. What took its place meanwhile stays. */
    readonly settle: (sending: Sending) => Stored<void>;
    readonly tryLater: (sending: Sending, wait: number) => Stored<void>;
    readonly reached: (id: DeviceId) => Stored<void>;

    /** Those that are on. */
    readonly channels: Stored<ReadonlyArray<StoredChannel>>;
    /** Turns one on, or off without anything to tell: what it has told is forgotten then. */
    readonly setChannel: (id: ChannelId, tells: ChannelTells | null) => Stored<void>;
    /** What these are to tell or to take back, for so long. */
    readonly claimForChannels: (
      ids: ReadonlyArray<ChannelId>,
      most: number,
      busy: number,
    ) => Stored<ReadonlyArray<ChannelSending>>;
    readonly untilChannels: (ids: ReadonlyArray<ChannelId>) => Stored<number | undefined>;
    /** What stands there now, by its mark; nothing if that is nothing. What is newer is still to be told. */
    readonly settleOnChannel: (sending: ChannelSending, mark: string | null) => Stored<void>;
    readonly tryChannelLater: (sending: ChannelSending, wait: number) => Stored<void>;
    readonly reachedByChannel: (id: ChannelId) => Stored<void>;
  }
>()("@loft/server/notifications/NotificationStore") {}

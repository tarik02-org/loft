import * as Schema from "effect/Schema";

import { NotificationKind } from "./NotificationChoice.ts";
import { PluginId } from "./Plugin.ts";
import { ThreadId } from "./Thread.ts";

const Base64UrlText = Schema.String.check(Schema.isPattern(/^[\w-]+$/), Schema.isMaxLength(200));

/** What a browser gives a page that a person lets notify them: where to send, and what to encrypt it for. */
export const PushAddress = Schema.Struct({
  endpoint: Schema.String.check(Schema.isMaxLength(2000)),
  p256dh: Base64UrlText,
  auth: Base64UrlText,
});
export type PushAddress = typeof PushAddress.Type;

export const DeviceId = Schema.String.pipe(Schema.brand("DeviceId"));
export type DeviceId = typeof DeviceId.Type;

/** A browser that shows notifications while no page of Loft is open. */
export const Device = Schema.Struct({
  id: DeviceId,
  /** What the browser says it is. */
  userAgent: Schema.String,
  /** Whether it is the browser that asks. */
  isHere: Schema.Boolean,
  /** Nobody has signed out there, but its sign-in ran out. It is told all the same. */
  hasExpired: Schema.Boolean,
  /** In milliseconds since the epoch, as all times here. */
  addedAt: Schema.Finite,
  /** When something was sent there last. */
  toldAt: Schema.NullOr(Schema.Finite),
});
export type Device = typeof Device.Type;

/** What a channel of a plugin tells: all that browsers are told, or only what waits for the person. */
export const ChannelTells = Schema.Literals(["all", "asks"]);
export type ChannelTells = typeof ChannelTells.Type;

/** The ID of its plugin, and its name behind that where the plugin has several. */
export const ChannelId = Schema.String.pipe(Schema.brand("ChannelId"));
export type ChannelId = typeof ChannelId.Type;

/** A way to a person beside browsers, which a plugin has. */
export const Channel = Schema.Struct({
  id: ChannelId,
  /** The plugin that people know it by. */
  of: PluginId,
  title: Schema.String,
  /** Whether it can tell anybody, or has to be set up first. */
  isReady: Schema.Boolean,
  /** Nothing while it is off. */
  tells: Schema.NullOr(ChannelTells),
  /** When something was sent there last. */
  toldAt: Schema.NullOr(Schema.Finite),
});
export type Channel = typeof Channel.Type;

/** The tag of what is told of many threads together. Each other one is that of its thread. `worker/sw.ts` knows it too. */
export const MANY = "many";
/** That of one that a person had sent to see that it works. */
export const TRIAL = "trial";

/** What a person was told of a thread, and has not looked at yet. */
export const Told = Schema.Struct({
  /** Another one each time that there is something new. */
  id: Schema.String,
  /** As `Pushed` has it. */
  tag: Schema.String,
  /** Nothing where it is of none. */
  threadId: Schema.NullOr(ThreadId),
  kind: NotificationKind,
  title: Schema.String,
  body: Schema.String,
  /** Where in the app it leads. */
  path: Schema.String,
  at: Schema.Finite,
});
export type Told = typeof Told.Type;

/** What is sent to a device, encrypted. A service worker of any later version has to understand it. */
export const Pushed = Schema.Struct({
  id: Schema.String,
  /** One with the same tag takes the place of the one before: that of its thread, or of all that are told together. */
  tag: Schema.String,
  title: Schema.String,
  body: Schema.String,
  path: Schema.String,
  /** Whether it comes without a sound. */
  isQuiet: Schema.Boolean,
});
export type Pushed = typeof Pushed.Type;

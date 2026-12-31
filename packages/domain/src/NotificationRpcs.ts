import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { NotFound, Rejected } from "./error.ts";
import { Channel, ChannelId, ChannelTells, Device, DeviceId, PushAddress, Told } from "./Notification.ts";
import { ThreadId } from "./Thread.ts";

const threads = { threadIds: Schema.Array(ThreadId) };

/** What a person is told while they are not in the app: `docs/internals/services.md`. */
export class NotificationRpcs extends RpcGroup.make(
  /** Which server a browser is to take them from, as its own public key. */
  Rpc.make("key", { success: Schema.String }),
  Rpc.make("devices", { success: Schema.Array(Device) }),
  /**
   * The browser that asks is told from now on, if a person has just turned that on there: `isNew`. Otherwise the app was
   * only opened again, and what the server has of the browser is brought up to date. Answers whether it is told: one that
   * somebody removed is not. It is known by its address, so twice is the same as once.
   */
  Rpc.make("add", {
    payload: { address: PushAddress, userAgent: Schema.String, origin: Schema.String, isNew: Schema.Boolean },
    success: Schema.Boolean,
    error: Rejected,
  }),
  Rpc.make("remove", { payload: { deviceId: DeviceId } }),
  /** Sends something there now, and says why that did not work. */
  Rpc.make("try", { payload: { deviceId: DeviceId }, error: Schema.Union([NotFound, Rejected]) }),
  /** Those that plugins have now. */
  Rpc.make("channels", { success: Schema.Array(Channel) }),
  /** Turns one on or off, or has it tell something else. */
  Rpc.make("setChannel", { payload: { id: ChannelId, tells: Schema.NullOr(ChannelTells) } }),
  /** Sends something there now, and says why that did not work. */
  Rpc.make("tryChannel", { payload: { id: ChannelId }, error: Schema.Union([NotFound, Rejected]) }),
  /** A person looks at these threads. What was told of them, and of their subagents, is over on all devices. */
  Rpc.make("seen", { payload: threads }),
  /**
   * They are in sight of somebody who did something a moment ago, and may see it by themselves: what there is to tell
   * waits a while for `seen`.
   */
  Rpc.make("inSight", { payload: threads }),
  /** What still holds of what was told, and nobody has looked at. */
  Rpc.make("told", { success: Schema.Array(Told) }),
).prefix("notifications.") {}

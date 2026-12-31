import type { SessionId } from "@loft/domain/Auth";
import type { NotFound, Rejected } from "@loft/domain/error";
import type { Channel, ChannelId, ChannelTells, Device, DeviceId, Pushed, Told } from "@loft/domain/Notification";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { NewDevice } from "./NotificationStore.ts";

/** What a person is told while they are not in the app: `docs/internals/services.md`. */
export class Notifications extends Context.Service<
  Notifications,
  {
    /** The server's public key, which browsers take messages from. */
    readonly key: Effect.Effect<string>;
    readonly devices: (here: SessionId | undefined) => Effect.Effect<ReadonlyArray<Device>>;
    /** Tells a browser from now on, if it is new or known. Answers whether it is. */
    readonly add: (device: NewDevice) => Effect.Effect<boolean, Rejected>;
    readonly remove: (id: DeviceId) => Effect.Effect<void>;
    /** Sends something there at once. */
    readonly try: (id: DeviceId) => Effect.Effect<void, NotFound | Rejected>;
    /** Those of the plugins that run. */
    readonly channels: Effect.Effect<ReadonlyArray<Channel>>;
    readonly setChannel: (id: ChannelId, tells: ChannelTells | null) => Effect.Effect<void>;
    readonly tryChannel: (id: ChannelId) => Effect.Effect<void, NotFound | Rejected>;
    /** Somebody looks at these threads. */
    readonly seen: (ids: ReadonlyArray<ThreadId>) => Effect.Effect<void>;
    /** Somebody may see what happens in them. */
    readonly inSight: (ids: ReadonlyArray<ThreadId>) => Effect.Effect<void>;
    /** Tells something that is of no thread, once. For as long as it holds, `notifications.told` has it too. */
    readonly tell: (message: Pick<Pushed, "id" | "tag" | "title" | "body" | "path">) => Effect.Effect<void>;
    /** What holds of what was told, the newest first. */
    readonly told: Effect.Effect<ReadonlyArray<Told>>;
  }
>()("@loft/server/notifications/Notifications") {}

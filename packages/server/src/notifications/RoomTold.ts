import type { Told } from "@loft/domain/Notification";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** Tells a person that the disk of a server is almost full and that Loft can do no more, once until there is room again. */
export class RoomTold extends Context.Service<
  RoomTold,
  {
    /** What holds of that. Browsers and the desktop app show nothing for long that is not among what holds. */
    readonly told: Effect.Effect<ReadonlyArray<Told>>;
  }
>()("@loft/server/notifications/RoomTold") {}

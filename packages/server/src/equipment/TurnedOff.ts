import type { SettingsPlace } from "@loft/domain/SettingsPlace";
import type { TurnedOff as Row } from "@loft/domain/TurnedOff";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

/** The connections that a person has turned off. It is no permission: nothing says who may use one that is on. */
export class TurnedOff extends Context.Service<
  TurnedOff,
  {
    readonly list: Effect.Effect<ReadonlyArray<Row>>;
    /** Asked at every use, as it may be turned off at any time. */
    readonly has: (place: SettingsPlace) => Effect.Effect<boolean>;
    /** At first, and whenever one is turned off or on, by any server. */
    readonly changes: Stream.Stream<void>;
    readonly set: (row: Row, isOff: boolean) => Effect.Effect<void>;
  }
>()("@loft/server/equipment/TurnedOff") {}

import type { EnvironmentId } from "@loft/domain/Environment";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Decide, MachineRecord } from "./MachineStore.ts";

/** Whether it can be worked with now. What is about to go to sleep is not touched any more. */
export const isAwake = ({ state, wanted, leaving }: Pick<MachineRecord, "state" | "wanted" | "leaving">): boolean =>
  state === "hot" && wanted === "hot" && leaving === null;

/** What is known of machines, for who waits for them too. `Machines` alone changes it. */
export class MachineRecords extends Context.Service<
  MachineRecords,
  {
    readonly get: (id: EnvironmentId) => Effect.Effect<MachineRecord | undefined>;
    /** All but those that are deleted. */
    readonly alive: Effect.Effect<ReadonlyArray<MachineRecord>>;
    /**
     * As `MachineStore.change`, and answers whether there was one. Those who wait for it are told, but not that somebody
     * worked there: that is said every few seconds, and nobody waits for it.
     */
    readonly change: (id: EnvironmentId, decide: Decide) => Effect.Effect<boolean>;
    /** To be called after a transaction in which one was changed: within it, nobody else sees that yet. */
    readonly changed: (id: EnvironmentId) => Effect.Effect<void>;
    /** Waits until its record is as asked. One that was never there has none. */
    readonly until: (
      id: EnvironmentId,
      isSo: (record: MachineRecord | undefined) => boolean,
    ) => Effect.Effect<MachineRecord | undefined>;
  }
>()("@loft/server/environments/MachineRecords") {}

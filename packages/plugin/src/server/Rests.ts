import type { Price } from "@loft/domain/Model";
import type { Thread } from "@loft/domain/Thread";
import type * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

import { Opening } from "../Opening.ts";

/** A thread of a person whose agent has nothing to do, while the provider of its model still keeps the conversation. */
export interface Rest {
  readonly thread: Thread;
  /** How many tokens the model had last, with its answer. */
  readonly size: number;
  /** What the model costs, if anybody knows. */
  readonly price: Price | null;
  /** Until when the provider keeps them at the least, and reads them again for less. In milliseconds since the epoch. */
  readonly keptUntil: number;
  /** What is set of the plugin for this thread, by the name that `PlaceOptions` has. */
  readonly option: (name: string) => Effect.Effect<Schema.Json | undefined>;
  /**
   * Has the conversation summed up, as a person can. Answers whether that was done. It is not if anything waits for the
   * person or still goes on, if they write in the thread just then, or if they have put it aside. Nor is it once the
   * provider may have forgotten the conversation, or if another server does it.
   */
  readonly sumUp: Effect.Effect<boolean>;
}

/**
 * What a plugin does while a thread rests. It begins when the agent has come to an end, and is interrupted once it goes
 * on. A server that has started begins it anew for threads that still rest, so whoever waits for a time asks how late it is.
 * A thread that an agent or an automation began is told to nobody.
 */
export class Rests extends Opening<Rests, (rest: Rest) => Effect.Effect<void>>()("@loft/plugin/server/Rests") {}

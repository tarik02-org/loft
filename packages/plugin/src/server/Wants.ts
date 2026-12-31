import type { ThreadId } from "@loft/domain/Thread";
import type * as Effect from "effect/Effect";

import { Opening } from "../Opening.ts";

/** Why the person is wanted in a thread that asks them nothing itself. */
export interface PluginWant {
  /** The plugin's own name for it. The person is notified of it once. */
  readonly id: string;
  /** What a notification says below the title of the thread. It has no word of what was said there. */
  readonly says: string;
  /** In milliseconds since the epoch. It counts until somebody writes in the thread after that. */
  readonly since: number;
}

export interface WantsOfPlugin {
  /** What there is of it in a thread now. It is asked again before each try, and what is no longer there is taken back. */
  readonly of: (id: ThreadId) => Effect.Effect<ReadonlyArray<PluginWant>>;
}

/**
 * Has the person notified of a thread that needs them for something the plugin knows. It is told as a question of the
 * agent is, by the same settings, and holds up nothing.
 */
export class Wants extends Opening<
  Wants,
  WantsOfPlugin,
  {
    /** There may be another one in the thread, or one less. Call it once that is stored. */
    readonly changed: (id: ThreadId) => Effect.Effect<void>;
  }
>()("@loft/plugin/server/Wants") {}

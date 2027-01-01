import type { ThreadId } from "@loft/domain/Thread";
import type * as Effect from "effect/Effect";

import { Opening } from "../Opening.ts";

/** Something of the plugin that will wake a thread by itself. */
export interface PluginWait {
  readonly threadId: ThreadId;
  /** The plugin's own name for it. */
  readonly id: string;
  /** In a few words, for people and agents: `acme/web#360`, `Look at the tests again`. */
  readonly name: string;
  /**
   * `work` is what comes once at its time, `listens` what may happen or not, such as news of something that is watched,
   * `watch` delays an answer until stopped, `notify` wakes without delaying an answer, and `repeats` what comes again and again: nobody's answer waits for that.
   */
  readonly kind: "work" | "listens" | "watch" | "notify" | "repeats";
  /** In milliseconds since the epoch. */
  readonly since: number;
  /** When it comes, if that is known. */
  readonly at?: number;
}

export interface WaitingFor {
  /** What will wake these threads, or any where none are said. The app asks again as a topic of the plugin changes. */
  readonly of: (threads: ReadonlyArray<ThreadId> | undefined) => Effect.Effect<ReadonlyArray<PluginWait>>;
}

/** What of a plugin wakes threads. A thread is not done as long as there is any, but for what repeats. */
export class Waits extends Opening<Waits, WaitingFor>()("@loft/plugin/server/Waits") {}

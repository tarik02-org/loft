import type { CallId } from "@loft/domain/CallId";
import type { ThreadId } from "@loft/domain/Thread";
import type * as Effect from "effect/Effect";

import { Opening } from "../Opening.ts";

/** What a message of a plugin goes back to. */
export type Origin =
  /** The agent of a thread had the plugin send it, with this call. */
  | { readonly _tag: "Call"; readonly threadId: ThreadId; readonly callId: CallId }
  /** The person wrote it themselves, or said that it holds: last at this time, in milliseconds since the epoch. */
  | { readonly _tag: "Person"; readonly at: number };

export interface OriginsOfPlugin {
  /**
   * Of a message that the plugin has sent into a thread with `Work`, by the key that it gave; without one, of the thread
   * itself, which it began. Nothing for what is not its own, or is not known any more: then nobody has asked for it.
   */
  readonly of: (message: {
    readonly threadId: ThreadId;
    readonly key: string | undefined;
  }) => Effect.Effect<Origin | undefined>;
}

/**
 * Says what the messages of a plugin go back to, so that an approver gets the words of the person that they came from. It
 * gives no leave itself.
 */
export class Origins extends Opening<Origins, OriginsOfPlugin>()("@loft/plugin/server/Origins") {}

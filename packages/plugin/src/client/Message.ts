import type { Mention } from "@loft/domain/Mention";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import { useService } from "../host/services.ts";
import type { Capture } from "./Capture.ts";

/**
 * The message that somebody is writing: that of the field that they wrote in last, or of a new thread if there is none.
 * Effects take it by `yield* Message`, and components by `useMessage()`.
 */
export class Message extends Context.Service<
  Message,
  {
    /** Puts text in it, to talk about it with an agent. */
    readonly quote: (text: string) => Effect.Effect<void>;
    /** Speaks of something in it, as dragging its tab there does. */
    readonly mention: (mention: Mention) => Effect.Effect<void>;
    /** Sends it along. */
    readonly attach: (capture: Capture) => Effect.Effect<void>;
  }
>()("@loft/plugin/client/Message") {}

export const useMessage = (): Message["Service"] => useService(Message);

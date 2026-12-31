import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { NotFound } from "./error.ts";
import { HandoverPreview, HandoverWay } from "./Handover.ts";
import { ThreadId } from "./Thread.ts";

export class HandoverRpcs extends RpcGroup.make(
  /** All ways that there are now, for settings. */
  Rpc.make("ways", { success: Schema.Array(HandoverWay) }),
  /** What the thread's next message brings about; `null` if nothing has to be handed over, or hardly anything. */
  Rpc.make("preview", {
    payload: { threadId: ThreadId },
    success: Schema.NullOr(HandoverPreview),
    error: NotFound,
  }),
).prefix("handover.") {}

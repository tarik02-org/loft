import { ThreadId } from "@loft/domain/Thread";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

export class SuggestionRpcs extends RpcGroup.make(
  /** What the person would probably write next. Nothing if nobody knows, or if the thread is not at its end. */
  Rpc.make("next", { payload: { threadId: ThreadId }, success: Schema.NullOr(Schema.String) }),
) {}

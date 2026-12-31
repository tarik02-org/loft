import { NotFound, Rejected } from "@loft/domain/error";
import { ThreadId } from "@loft/domain/Thread";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

/** What a thread was called, and is called now. */
const Renamed = Schema.Struct({ was: Schema.String, is: Schema.String });

export class TitleRpcs extends RpcGroup.make(
  /** Finds a new one by all that was said, whoever gave it the one that it has. */
  Rpc.make("regenerate", {
    payload: { threadId: ThreadId },
    success: Renamed,
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** Calls it `is`, unless it is called something else than `was` by then. */
  Rpc.make("retitle", { payload: { threadId: ThreadId, ...Renamed.fields }, error: NotFound }),
) {}

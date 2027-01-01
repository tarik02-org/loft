import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { NotFound } from "./error.ts";
import { ThreadId } from "./Thread.ts";
import { MorePieces, PartName, PendingInstructions, PieceName, PieceText, ThreadContext } from "./ThreadContext.ts";

export class ContextRpcs extends RpcGroup.make(
  Rpc.make("thread", { payload: { threadId: ThreadId }, success: ThreadContext, error: NotFound }),
  /** Updated custom instructions waiting for the next turn, or `null` when up to date. */
  Rpc.make("pendingInstructions", {
    payload: { threadId: ThreadId },
    success: Schema.NullOr(PendingInstructions),
    error: NotFound,
  }),
  /** How far the thread has come: the position of the last thing in it, now and whenever there is more. */
  Rpc.make("follow", { payload: { threadId: ThreadId }, success: Schema.Finite, error: NotFound, stream: true }),
  /** The text of a part. */
  Rpc.make("part", { payload: PartName, success: Schema.String, error: NotFound }),
  /** All that the conversation is made of, and then what comes; `withSummedUp` also what the agent has no more. */
  Rpc.make("pieces", {
    payload: { threadId: ThreadId, withSummedUp: Schema.Boolean },
    success: MorePieces,
    error: NotFound,
    stream: true,
  }),
  Rpc.make("piece", { payload: PieceName, success: PieceText, error: NotFound }),
).prefix("context.") {}

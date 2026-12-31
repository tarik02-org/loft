import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { NotFound } from "./error.ts";
import { ThreadId } from "./Thread.ts";
import { ThreadUsage } from "./Usage.ts";

export class UsageRpcs extends RpcGroup.make(
  Rpc.make("thread", { payload: { threadId: ThreadId }, success: ThreadUsage, error: NotFound }),
).prefix("usage.") {}

import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { made } from "./newId.ts";
import { NotFound, Rejected } from "./error.ts";
import { EventSource, NewSubscription, Subscription, SubscriptionId } from "./Subscription.ts";
import { ThreadId } from "./Thread.ts";

export class SubscriptionRpcs extends RpcGroup.make(
  /** Of all threads, with those that ended lately. */
  Rpc.make("list", { success: Schema.Array(Subscription) }),
  /** What the servers offer that the thread may use. They are asked now. */
  Rpc.make("sources", { payload: { threadId: ThreadId }, success: Schema.Array(EventSource), error: NotFound }),
  Rpc.make("subscribe", {
    payload: { ...made, threadId: ThreadId, ...NewSubscription.fields },
    success: Subscription,
    error: Schema.Union([NotFound, Rejected]),
  }),
  Rpc.make("end", { payload: { subscriptionId: SubscriptionId }, error: NotFound }),
).prefix("subscriptions.") {}

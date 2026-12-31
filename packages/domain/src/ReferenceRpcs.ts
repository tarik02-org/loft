import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { NotFound } from "./error.ts";
import { Fragment, Reference, Selected, ShownReference } from "./Reference.ts";

/** Exact places in threads. */
export class ReferenceRpcs extends RpcGroup.make(
  /** The place of what somebody selected. */
  Rpc.make("find", { payload: Selected, success: Reference, error: NotFound }),
  /** What stands at a place, and what it takes to show it. */
  Rpc.make("read", { payload: Fragment, success: ShownReference, error: NotFound }),
).prefix("references.") {}

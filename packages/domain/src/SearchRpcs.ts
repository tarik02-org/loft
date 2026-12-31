import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { NotFound } from "./error.ts";
import { FindInThread, Found, Match, SearchFor } from "./Search.ts";

export class SearchRpcs extends RpcGroup.make(
  /** What was said and called in all threads, and their titles. */
  Rpc.make("find", { payload: SearchFor, success: Found }),
  /** All places of a thread where it is, in their order: those that nobody has loaded too. */
  Rpc.make("inThread", { payload: FindInThread, success: Schema.Array(Match), error: NotFound }),
).prefix("search.") {}

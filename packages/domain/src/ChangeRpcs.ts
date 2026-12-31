import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { News } from "./Change.ts";

export class ChangeRpcs extends RpcGroup.make(
  /**
   * What is not as it was, whoever changed it. All topics come first, also those of plugins that run: what happened before somebody listened is not
   * known. For who reads slowly, changes come together, each topic once.
   */
  Rpc.make("watch", { success: Schema.Array(News), stream: true }),
).prefix("changes.") {}

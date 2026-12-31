import { Rejected } from "@loft/domain/error";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { Topic } from "./Topic.ts";

export class NtfyRpcs extends RpcGroup.make(
  /** Nothing before a person has set it up. */
  Rpc.make("topic", { success: Schema.NullOr(Topic) }),
  Rpc.make("save", { payload: Topic, error: Rejected }),
  Rpc.make("remove"),
) {}

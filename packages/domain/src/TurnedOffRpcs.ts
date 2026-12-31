import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { SessionNeeded } from "./Secret.ts";
import { TurnedOff } from "./TurnedOff.ts";

export class TurnedOffRpcs extends RpcGroup.make(
  Rpc.make("list", { success: Schema.Array(TurnedOff) }),
  Rpc.make("set", { payload: { ...TurnedOff.fields, isOff: Schema.Boolean }, error: SessionNeeded }),
).prefix("turnedOff.") {}

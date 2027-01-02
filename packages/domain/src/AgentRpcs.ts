import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { Agent, SaveAgent } from "./Agent.ts";
import { AgentId } from "./AgentId.ts";
import { NotFound, Rejected } from "./error.ts";
import { made } from "./newId.ts";

export class AgentRpcs extends RpcGroup.make(
  Rpc.make("list", { success: Schema.Array(Agent) }),
  Rpc.make("create", { payload: { ...made, ...SaveAgent.fields }, success: Agent, error: Rejected }),
  /** Its threads work as it says now, from their next message on. Its level counts at once. */
  Rpc.make("update", {
    payload: { agentId: AgentId, ...SaveAgent.fields },
    success: Agent,
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** Threads that have it go on with what it said. */
  Rpc.make("remove", { payload: { agentId: AgentId } }),
).prefix("agents.") {}

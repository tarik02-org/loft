import { NotFound, Rejected } from "@loft/domain/error";
import { ProjectId } from "@loft/domain/Project";
import { made } from "@loft/domain/newId";
import type { SentAgain } from "@loft/domain/sentAgain";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { Automation, AutomationGone, AutomationId, Run, SaveAutomation } from "./Automation.ts";

const one = { automationId: AutomationId };

export class AutomationRpcs extends RpcGroup.make(
  Rpc.make("list", { success: Schema.Array(Automation) }),
  Rpc.make("create", {
    payload: { ...made, ...SaveAutomation.fields },
    success: Automation,
    error: Schema.Union([NotFound, Rejected]),
  }),
  Rpc.make("save", {
    payload: { ...made, ...one, ...SaveAutomation.fields },
    success: Automation,
    error: Schema.Union([AutomationGone, NotFound, Rejected]),
  }),
  /** Turns it on or off, and leaves the rest as it is. */
  Rpc.make("turn", {
    payload: { ...one, isOn: Schema.Boolean },
    success: Automation,
    error: Schema.Union([AutomationGone, NotFound, Rejected]),
  }),
  Rpc.make("remove", { payload: one }),
  /** How many things there are now in what a source looks at, for somebody who writes what that is. */
  Rpc.make("look", {
    payload: { projectId: ProjectId, source: Schema.String, wanted: Schema.Json },
    success: Schema.Int,
    error: Rejected,
  }),
  /** Beside its times, which stay as they are. */
  Rpc.make("runNow", { payload: { ...made, ...one }, success: Run, error: AutomationGone }),
  /** The newest first. */
  Rpc.make("runs", { payload: one, success: Schema.Array(Run) }),
) {}

/** Why it does no harm to send each once more. */
export const SENT_AGAIN = {
  list: "read",
  create: "once",
  // It may make a project.
  save: "once",
  turn: "same",
  remove: "gone",
  look: "read",
  runNow: "once",
  runs: "read",
} as const satisfies Record<string, SentAgain>;

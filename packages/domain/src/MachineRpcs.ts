import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { made } from "./newId.ts";
import { Environment, EnvironmentId } from "./Environment.ts";
import { NotFound, Rejected } from "./error.ts";
import {
  ChangeMany,
  ShownProvider,
  Machine,
  NewMachine,
  RenewCost,
  RenewMachine,
  ResizeCost,
  ResizeMachine,
  UpdateMachine,
} from "./Machine.ts";
import { SaveTemplate, Template, TemplateId } from "./Template.ts";

const one = { environmentId: EnvironmentId };

/** Environments that Loft makes, what they are made from and by whom. */
export class MachineRpcs extends RpcGroup.make(
  /** All that Loft made and did not delete. */
  Rpc.make("list", { success: Schema.Array(Machine) }),
  /** Answers before it runs. */
  Rpc.make("create", {
    payload: { ...made, ...NewMachine.fields },
    success: Environment,
    error: Schema.Union([NotFound, Rejected]),
  }),
  Rpc.make("update", { payload: { ...one, ...UpdateMachine.fields }, error: Schema.Union([NotFound, Rejected]) }),
  /** Answers what that costs, or has cost. If it is more than it may cost, nothing was changed. */
  Rpc.make("resize", {
    payload: { ...one, ...ResizeMachine.fields },
    success: ResizeCost,
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** Brings it to what its template says by now. Else as `resize`; one that is made anew is there a while later. */
  Rpc.make("renew", {
    payload: { ...one, ...RenewMachine.fields },
    success: RenewCost,
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** With all that is in it, and its archive. */
  Rpc.make("remove", { payload: one, error: NotFound }),
  /** Answers once it is noted. Why one was not changed stands in `queued` of that one. */
  Rpc.make("changeMany", { payload: { ...made, ...ChangeMany.fields } }),
  /** What has not begun does not begin any more, and why others were not changed is forgotten. */
  Rpc.make("stopMany", { payload: { environmentIds: Schema.Array(EnvironmentId) } }),
  Rpc.make("providers", { success: Schema.Array(ShownProvider) }),
  Rpc.make("templates", { success: Schema.Array(Template) }),
  Rpc.make("createTemplate", {
    payload: { ...made, ...SaveTemplate.fields },
    success: Template,
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** Environments that were made from it stay as they are. */
  Rpc.make("updateTemplate", {
    payload: { templateId: TemplateId, ...SaveTemplate.fields },
    success: Template,
    error: Schema.Union([NotFound, Rejected]),
  }),
  Rpc.make("removeTemplate", { payload: { templateId: TemplateId } }),
).prefix("machines.") {}

import { ModelId } from "@loft/domain/Model";
import type { ModelTask } from "@loft/domain/ModelTask";
import * as Schema from "effect/Schema";

export const TASK: ModelTask = { name: "handover/summary", title: "Handoff summaries" };

/** What a person says of the summary for one handoff. */
export const SummaryOptions = Schema.Struct({
  /** A `Model`'s ID. Without it, the one that settings say for the task. */
  model: Schema.optionalKey(ModelId),
});
export type SummaryOptions = typeof SummaryOptions.Type;

/** What the app says of one. */
export const SummaryDetails = Schema.Struct({
  /** The name of the model; `null` where nobody is asked, as one is there already. */
  by: Schema.NullOr(Schema.String),
});
export type SummaryDetails = typeof SummaryDetails.Type;

import * as Thread from "@loft/domain/Thread";
import * as Schema from "effect/Schema";

/** What the agent knows the call by. */
export const nameOfLeft = (n: number): string => `call-${n}`;

export const LeftOutcome = Schema.fromJsonString(Schema.Struct(Thread.OutcomeItem.fields));

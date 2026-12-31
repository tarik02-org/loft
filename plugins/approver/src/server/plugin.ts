import { Approvers } from "@loft/plugin/server/Approvers";
import type { Approval } from "@loft/plugin/server/Approvers";
import { Models } from "@loft/plugin/server/Models";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";

import { DESCRIPTION, ID, NAME, TASK } from "../Approver.ts";
import { approvalOf, Decision, instructionsFor, textFor } from "./wording.ts";

const ASK: Approval = { _tag: "Ask" };

/** Has the small model look whether the person has asked for something already. */
export const approverPlugin = ServerPlugin.make({
  id: ID,
  name: NAME,
  description: DESCRIPTION,
  layer: Approvers.addMade(
    Effect.map(Models, (models) => ({
      title: "Small model",
      decide: Effect.fn("Approver.decide")(function* (one) {
        const of = { threadId: one.threadId };
        if (
          !one.steps.some(({ _tag }) => _tag === "Said" || _tag === "Standing") ||
          (yield* models.small(of, TASK)) === undefined
        ) {
          return ASK;
        }
        const asking = { of, task: TASK, instructions: instructionsFor(one), text: textFor(one) };
        return yield* models.askFor(Decision, asking).pipe(
          Effect.map(({ answer }) => approvalOf(answer)),
          Effect.catch((error) =>
            Effect.as(Effect.logInfo("The small model did not say whether something is allowed", { error }), ASK),
          ),
        );
      }),
    })),
  ),
});

export default approverPlugin;

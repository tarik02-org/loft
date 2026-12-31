import * as Tool from "@loft/engine/Tool";
import type { Thread } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Approving } from "../access/Approving.ts";
import { makeHandingOn, NAMED } from "./handingOn.ts";

const MOST = 5;

/** Lets an agent show whoever gives it leave what it goes by, as that was said. */
export const makeGoesBy = Effect.fn("makeGoesBy")(function* (thread: Pick<Thread, "id" | "projectId">) {
  const approving = yield* Approving;
  const handing = yield* makeHandingOn(thread);

  return Tool.own({
    name: "goes_by",
    rareFor: "showing where the person asked for something, before you do what needs their leave",
    description: [
      "Say what the leave that you need next goes by, where the person asked for it in another thread or long ago. Whoever decides sees the messages as they were said, with who said them, and what the person has said there since.",
      "It gives no leave itself. Make the call that needs it after that, in the same turn.",
    ].join(" "),
    input: Schema.Struct({
      messages: Schema.Array(Schema.NonEmptyString)
        .check(Schema.isMinLength(1), Schema.isMaxLength(MOST))
        .annotate({ description: `What was said: ${NAMED}` }),
    }),
    output: Schema.String,
    resumable: true,
    run: Effect.fnUntraced(function* ({ messages }, { callId }) {
      const { citations } = yield* handing.look({ forward: messages }, { threadId: thread.id, callId });
      yield* approving.goBy(thread.id, citations);
      const text = "Shown with what you ask leave for in this turn. Make that call now.";
      return { value: text, text };
    }),
  });
});

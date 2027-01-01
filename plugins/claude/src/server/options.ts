import { readOptions } from "@loft/engine/Engine";
import * as Schema from "effect/Schema";

/** What can be set of this engine alone. */
export const ClaudeOptions = Schema.Struct({
  mostDollars: Schema.optionalKey(
    Schema.Finite.check(Schema.isBetween({ minimum: 0.01, maximum: 10_000 })).annotate({
      title: "Most dollars for a run",
      description:
        "The agent stops once a run has cost more, by the list prices of the SDK. The last answer may exceed it.",
    }),
  ),
  fallbackModel: Schema.optionalKey(
    Schema.NonEmptyString.annotate({
      title: "Fallback model",
      description: "The provider's name of another model of its own, which answers while the first one is overloaded.",
    }),
  ),
  prompt: Schema.optionalKey(
    Schema.Union([
      Schema.Literal("loft").annotate({ title: "Loft's own" }),
      Schema.Literal("claudeCode").annotate({ title: "Claude Code's, with Loft's after it" }),
    ]).annotate({
      title: "Prompt",
      description:
        "Loft's own is usual. Claude Code's adds 1,600 to 4,100 tokens, by the model, and speaks of a terminal and commands that are not here.",
    }),
  ),
});
export type ClaudeOptions = typeof ClaudeOptions.Type;

export const readClaudeOptions = readOptions(ClaudeOptions);

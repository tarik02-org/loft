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
/**
 * What people said before every engine had the level "Off" of an effort and the context for it. Profiles have these still:
 * without them, one that was not to think would begin to.
 */
const former = {
  thinking: Schema.optionalKey(Schema.Literals(["adaptive", "off"])),
  window: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 100_000, maximum: 1_000_000 }))),
};
export const FORMER_OPTIONS = Object.keys(former);
const ReadOptions = Schema.Struct({ ...ClaudeOptions.fields, ...former });
export type ClaudeOptions = typeof ReadOptions.Type;

export const readClaudeOptions = readOptions(ReadOptions);

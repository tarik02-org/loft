import { outermost } from "@loft/domain/CallId";
import type { CallId } from "@loft/domain/CallId";
import { SCRIPT_TOOL } from "@loft/domain/OwnTool";
import { factsOf } from "@loft/domain/ToolFacts";
import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";

/** The same of a call that failed: what a script did before is done all the same. */
const failedWith = (failure: Tool.ToolFailure, asides: ReadonlyArray<string>): Tool.ToolFailure =>
  asides.length === 0
    ? failure
    : new Tool.ToolFailure({ ...factsOf(failure), message: [failure.message, ...asides].join("\n\n") });

const added = (output: string | Tool.ToolOutput, asides: ReadonlyArray<string>): string | Tool.ToolOutput => {
  if (asides.length === 0) {
    return output;
  }
  const { text, ...rest } = Tool.outputOf(output);
  return { ...rest, text: [text, ...asides].join("\n\n") };
};

/** Has results say more than the tool did. That of a call in a script comes with the script's, which takes results as they are. */
export const makeAsides = (asidesOf: (tool: string, input: unknown) => Effect.Effect<ReadonlyArray<string>>) => {
  const later = new Map<CallId, ReadonlyArray<string>>();
  return (one: Tool.Tool): Tool.Tool => ({
    ...one,
    run: (input, call) =>
      Effect.gen(function* () {
        const outer = outermost(call.callId);
        const ofScript = () => {
          const said = one.name === SCRIPT_TOOL ? (later.get(outer) ?? []) : [];
          later.delete(outer);
          return said;
        };
        const output = yield* Effect.catchTag(one.run(input, call), "ToolFailure", (failure) =>
          call.inScript ? failure : failedWith(failure, ofScript()),
        );
        const asides = yield* asidesOf(one.name, input);
        if (call.inScript) {
          later.set(outer, [...(later.get(outer) ?? []), ...asides]);
          return output;
        }
        return added(output, [...ofScript(), ...asides]);
      }),
  });
};

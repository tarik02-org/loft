import { CallId } from "@loft/domain/CallId";
import { SCRIPT_TOOL } from "@loft/domain/OwnTool";
import * as Tool from "@loft/engine/Tool";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { makeAsides } from "./asides.ts";

const toolCalled = (name: string, answer: Effect.Effect<string, Tool.ToolFailure>): Tool.Tool => ({
  name,
  description: "",
  parameters: {},
  resumable: false,
  readOnly: false,
  run: () => answer,
});
const callOf = (id: string, inScript = false): Tool.ToolCall => ({
  callId: CallId.make(id),
  inScript,
  output: () => {},
  resumes: () => false,
});
/** Each call of `write` has something to be said beside it. */
const withAsides = () => makeAsides((name) => Effect.succeed(name === "write" ? ["[Loft: outside]"] : []));

it.effect("says it with what an agent's own call answers, and nothing where there is nothing to say", () =>
  Effect.gen(function* () {
    const having = withAsides();
    const written = having(toolCalled("write", Effect.succeed("done"))).run({}, callOf("one"));
    expect(yield* written).toEqual({ text: "done\n\n[Loft: outside]" });
    expect(yield* having(toolCalled("read", Effect.succeed("text"))).run({}, callOf("two"))).toBe("text");
  }),
);

it.effect("tells of what a script did with its result, and not in the middle of it", () =>
  Effect.gen(function* () {
    const having = withAsides();
    const write = having(toolCalled("write", Effect.succeed("done")));
    const inside = write.run({}, callOf("one/c1", true));
    const script = having(toolCalled(SCRIPT_TOOL, Effect.andThen(inside, Effect.succeed("result"))));
    expect(yield* inside).toBe("done");
    // Said twice, as it was done twice, and only by the script that did it.
    expect(yield* script.run({}, callOf("one"))).toEqual({ text: "result\n\n[Loft: outside]\n\n[Loft: outside]" });
    const other = having(toolCalled(SCRIPT_TOOL, Effect.succeed("result")));
    expect(yield* other.run({}, callOf("two"))).toBe("result");
  }),
);

it.effect("tells of it also where the script failed in the end", () =>
  Effect.gen(function* () {
    const having = withAsides();
    const inside = having(toolCalled("write", Effect.succeed("done"))).run({}, callOf("one/c1", true));
    const script = having(toolCalled(SCRIPT_TOOL, Effect.andThen(inside, Tool.failed("no luck"))));
    const failure = yield* Effect.flip(script.run({}, callOf("one")));
    expect(failure.message).toBe("no luck\n\n[Loft: outside]");
  }),
);

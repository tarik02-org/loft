import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";

import { commandAnswer, commandWords } from "./commandAnswer.ts";

const told = (output: string, exitCode: number, inScript: boolean) =>
  commandAnswer({ output, exitCode }, { inScript }).pipe(
    Effect.map(({ value, text }) => ({ value, text })),
    Effect.catchTag("ToolFailure", ({ message }) => Effect.succeed({ failed: message })),
  );

it.effect("gives a script what was printed as it is, and the code, whatever that is", () =>
  Effect.gen(function* () {
    const ends = [
      { output: "a\n\n", exitCode: 0 },
      { output: "", exitCode: 0 },
      { output: "", exitCode: 1 },
      { output: "why\n", exitCode: 3 },
    ];
    const answers = yield* Effect.forEach(ends, ({ output, exitCode }) => told(output, exitCode, true));
    expect(answers.map((answer) => ("value" in answer ? answer.value : answer))).toEqual(ends);
  }),
);

it.effect("tells an agent in words, and that a command failed", () =>
  Effect.gen(function* () {
    expect(yield* told("a\n\n", 0, false)).toMatchObject({ text: "a" });
    expect(yield* told("", 0, false)).toMatchObject({ text: "(no output)" });
    expect(yield* told("", 1, false)).toEqual({ failed: "Exit code 1" });
    expect(yield* told("why\n", 3, false)).toEqual({ failed: "why\n\nExit code 3" });
    expect(commandWords({ output: "a\n", exitCode: 0, note: "(Gone.)" })).toBe("a\n\n(Gone.)");
  }),
);

import { CallId } from "@loft/domain/CallId";
import { answerIn } from "@loft/domain/ToolFacts";
import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as SqlError from "effect/sql/SqlError";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";

import { knowing, limited, outlasting } from "./toolGuards.ts";

const call: Tool.ToolCall = { callId: CallId.make("1"), inScript: false, output: () => undefined, resumes: () => true };
const toolOf = (run: Tool.Tool["run"], resumable = true): Tool.Tool => ({
  name: "look",
  description: "",
  parameters: {},
  resumable,
  readOnly: true,
  run,
});
const textOf = (output: string | Tool.ToolOutput) => (typeof output === "string" ? output : output.text);

it.live("cuts what a call answers to what engines count on, and keeps its pictures", () =>
  Effect.gen(function* () {
    const image = { mimeType: "image/png" as const, bytes: new Uint8Array([1]) };
    const cut = yield* limited(
      toolOf(() => Effect.succeed({ text: "a".repeat(Tool.LONGEST_OUTPUT + 1), images: [image] })),
    ).run({}, call);
    const [, shown] =
      /^(a+)\n\n\[Only the beginning is shown: \d+ of 100001 characters\. In a script, [^\]]+\]$/.exec(textOf(cut)) ??
      [];
    expect(textOf(cut)).toContain(`: ${shown?.length ?? 0} of `);
    expect(textOf(cut).length).toBeLessThanOrEqual(Tool.LONGEST_OUTPUT);
    expect(cut).toMatchObject({ images: [image] });
  }),
);

it.live("cuts an answer and not what is said to the agent behind it, of what worked and of what failed", () =>
  Effect.gen(function* () {
    const printed = "ok\n".repeat(Tool.LONGEST_OUTPUT);
    const facts = { exitCode: 3, answer: { start: 0, end: printed.length } };
    const said = `${printed}\n\nExit code 3`;
    const all = [
      Effect.succeed({ text: said, ...facts }),
      Effect.fail(new Tool.ToolFailure({ message: said, ...facts })),
    ];
    const cut = yield* Effect.forEach(all, (run) =>
      limited(toolOf(() => run))
        .run({}, call)
        .pipe(Effect.catch(Effect.succeed), Effect.map(Tool.outputOf)),
    );
    for (const output of cut) {
      expect(output.text.length).toBeLessThanOrEqual(Tool.LONGEST_OUTPUT);
      expect(output.text).toMatch(/^ok\n[^]*\[Only the beginning is shown: [^\]]*\]\n\nExit code 3$/);
      expect(answerIn(output.text, output)).toMatch(/^(?:ok\n)+(?:ok?)?$/);
      expect(output.exitCode).toBe(3);
    }
  }),
);

const answer = (text: string, inScript: boolean) =>
  limited(toolOf(() => Effect.succeed(text))).run({}, { ...call, inScript });

it.live("leaves alone what is just as long as that, and what a script takes", () =>
  Effect.gen(function* () {
    const [longest, longer] = ["a".repeat(Tool.LONGEST_OUTPUT), "a".repeat(Tool.LONGEST_OUTPUT + 1)];
    expect(yield* answer(longest, false)).toBe(longest);
    expect(yield* answer(longer, true)).toBe(longer);
  }),
);

it.live("leaves no half of a character where it cuts", () =>
  Effect.gen(function* () {
    // Each takes two places, and one more before them has the cut fall between both.
    const all = ["", "a"].map((before) => `${before}${"😀".repeat(Tool.LONGEST_OUTPUT)}`);
    const cut = yield* Effect.forEach(all, (text) => limited(toolOf(() => Effect.succeed(text))).run({}, call), {
      concurrency: "unbounded",
    });
    expect(cut.map((output) => textOf(output).isWellFormed())).toEqual([true, true]);
  }),
);

it.live("makes a call again after an outage only if it may run twice", () =>
  Effect.gen(function* () {
    const outage = new SqlError.SqlError({ reason: new SqlError.ConnectionError({ cause: new Error("away") }) });
    const tries = Effect.fnUntraced(function* (resumable: boolean) {
      let count = 0;
      const tool = toolOf(
        () =>
          Effect.suspend(() => {
            count += 1;
            return count === 1 ? Effect.die(outage) : Effect.succeed("here");
          }),
        resumable,
      );
      const running = yield* Effect.forkChild(Effect.exit(outlasting(tool).run({}, call)));
      yield* TestClock.adjust("1 minute");
      const { _tag: end } = yield* Fiber.join(running);
      return { count, end };
    });
    const seen = yield* Effect.all([tries(true), tries(false)]).pipe(Effect.provide(TestClock.layer()), Effect.scoped);
    expect(seen).toEqual([
      { count: 2, end: "Success" },
      { count: 1, end: "Failure" },
    ]);
  }),
);

it.live("tells what a call asks, however deep, whether its end is one for good", () =>
  Effect.gen(function* () {
    const asked = toolOf(() => Effect.map(Tool.CallResumes, (resumes) => String(resumes())));
    const answers = yield* Effect.forEach(
      [true, false],
      (resumes) => knowing(asked).run({}, { ...call, resumes: () => resumes }),
      { concurrency: "unbounded" },
    );
    expect(answers).toEqual(["true", "false"]);
  }),
);

it.live("hides whole secrets before cutting a direct answer or failure, but lets a script use them", () =>
  Effect.gen(function* () {
    const token = `ghp_${"x".repeat(36)}`;
    const key = "-----BEGIN PRIVATE KEY-----\nnot-for-the-model\n-----END PRIVATE KEY-----";
    const text = `${key} ${token} done`;
    const failure = limited(toolOf(() => Effect.fail(Tool.failed(text))));
    expect(textOf(yield* answer(text, false))).toBe("*** *** done");
    expect((yield* Effect.flip(failure.run({}, call))).message).toBe("*** *** done");
    expect(yield* answer(text, true)).toBe(text);
    expect((yield* Effect.flip(failure.run({}, { ...call, inScript: true }))).message).toBe(text);
  }),
);

it.live("keeps what's behind a direct answer outside it after hiding a token", () =>
  Effect.gen(function* () {
    const body = `found ghp_${"x".repeat(36)}`;
    const range = { start: 0, end: body.length };
    const direct = limited(
      toolOf(() => Effect.succeed({ text: `${body}\nExit code 0`, answer: range, sgr: [[6, "31"]] })),
    );
    const output = Tool.outputOf(yield* direct.run({}, call));
    expect(answerIn(output.text, output)).toBe("found ***");
    expect(output.sgr).toBeUndefined();
  }),
);

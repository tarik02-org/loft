import { CallId } from "@loft/domain/CallId";
import { answerOf } from "@loft/engine/Tool";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { makeLongAnswers } from "./longAnswers.ts";

const sizeOf = (text: string) => new TextEncoder().encode(text).length;
/** What the program lets through, in bytes. */
const LIMIT = 10_240;
const readRest = ({ tool }: ReturnType<typeof makeLongAnswers>, answer: number, from: number) =>
  Effect.map(
    answerOf(tool, { answer, from }, { callId: CallId.make("c"), resumes: () => false }),
    ({ output, isError }) => ({ text: output.text, isError }),
  );
/** Follows what an answer says of how to get the rest, to its end. */
const wholeOf = Effect.fnUntraced(function* (answers: ReturnType<typeof makeLongAnswers>, shown: string) {
  const {
    start = "",
    answer,
    from,
  } = /^(?<start>.*)\n\n\[\d+ characters are left out here\. read_rest has them, with answer (?<answer>\d+) from (?<from>\d+) on\.\]\n\n/s.exec(
    shown,
  )?.groups ?? {};
  let whole = start;
  let next = Number(from);
  while (!Number.isNaN(next)) {
    const { text } = yield* readRest(answers, Number(answer), next);
    expect(sizeOf(text)).toBeLessThanOrEqual(LIMIT);
    const more = /^(?<piece>.*)\n\n\[\d+ more characters: go on from (?<on>\d+)\.\]$/s.exec(text)?.groups;
    whole += more?.["piece"] ?? text;
    next = Number(more?.["on"] ?? Number.NaN);
  }
  return whole;
});

it.effect.each<readonly [string, string]>([
  ["plain letters", "abcdefghi\n".repeat(5000)],
  ["letters of two bytes", "порт і маяк\n".repeat(3000)],
  ["signs of four bytes", "🚢⚓ ".repeat(4000)],
])("lets nothing get lost of an answer that is too long: %s", ([, text]) =>
  Effect.gen(function* () {
    const answers = makeLongAnswers();
    const shown = answers.fitting(text);
    expect(sizeOf(shown)).toBeLessThanOrEqual(LIMIT);
    expect(text.endsWith(shown.slice(-1000))).toBe(true);
    expect(yield* wholeOf(answers, shown)).toBe(text);
  }),
);

it.effect("leaves an answer that fits as it is, and says when there is nothing more", () =>
  Effect.gen(function* () {
    const answers = makeLongAnswers();
    expect(answers.fitting("a".repeat(10_000))).toBe("a".repeat(10_000));
    answers.fitting("b".repeat(10_001));
    expect(yield* readRest(answers, 1, 10_001)).toEqual({ text: "(nothing more)", isError: false });
  }),
);

it.effect("keeps the last twenty, and says so of one that is gone", () =>
  Effect.gen(function* () {
    const answers = makeLongAnswers();
    for (let count = 1; count <= 21; count += 1) {
      answers.fitting(`${count} `.repeat(9000));
    }
    expect(yield* readRest(answers, 1, 0)).toEqual({
      text: "That answer is not kept any more. Ask the tool again.",
      isError: true,
    });
    expect((yield* readRest(answers, 2, 0)).text).toMatch(/^2 2 /);
    expect((yield* readRest(answers, 21, 0)).text).toMatch(/^21 21 /);
  }),
);

import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";

import { ForgeProblem } from "./Forge.ts";
import { problemOfAnswer } from "./problem.ts";

const NOW = Date.UTC(2026, 11, 25, 12);
const MINUTE = 60_000;

const decodeForgeProblem = Schema.decodeUnknownSync(ForgeProblem);
const encodeForgeProblem = Schema.encodeSync(ForgeProblem);

it("keeps the reason a string on the wire", () => {
  const wire = { _tag: "ForgeProblem", reason: "Busy", detail: "Try again later", wait: MINUTE };
  const problem = decodeForgeProblem(wire);
  expect(problem.reason).toEqual({ _tag: "Busy" });
  expect(encodeForgeProblem(problem)).toEqual(wire);
});

it.effect.each([
  ["seconds", "5400", 90 * MINUTE],
  ["a date", "Fri, 25 Dec 2026 13:30:00 GMT", 90 * MINUTE],
  ["nothing that can be read", "soon", undefined],
] as const)("waits for as long as a host says that was asked too much: %s", ([, after, wait]) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const headers = Headers.fromInput({ "retry-after": after });
    const problem = yield* Effect.flip(problemOfAnswer("Octo", { status: 429, headers }));
    expect(problem).toMatchObject({ _tag: "ForgeProblem", reason: { _tag: "Busy" } });
    expect(problem.wait).toBe(wait);
  }),
);

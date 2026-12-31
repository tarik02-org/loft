import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";

import { problemOfAnswer } from "./problem.ts";

const NOW = Date.UTC(2026, 11, 25, 12);
const MINUTE = 60_000;

it.effect.each([
  ["seconds", "5400", 90 * MINUTE],
  ["a date", "Fri, 25 Dec 2026 13:30:00 GMT", 90 * MINUTE],
  ["nothing that can be read", "soon", undefined],
] as const)("waits for as long as a host says that was asked too much: %s", ([, after, wait]) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const headers = Headers.fromInput({ "retry-after": after });
    const problem = yield* Effect.flip(problemOfAnswer("Octo", { status: 429, headers }));
    expect(problem).toMatchObject({ _tag: "ForgeProblem", reason: "Busy" });
    expect(problem.wait).toBe(wait);
  }),
);

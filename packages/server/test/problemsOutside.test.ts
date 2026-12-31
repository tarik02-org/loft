// @module-tag database
import { problemsPlugin } from "@loft/plugin-problems/server/plugin";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { reaching, tellAs } from "./support/kits/outsideAccess.ts";
import { say, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";

// With a whole Loft: who has a hand in a turn, and which tools its agent is given for that, only all of it knows.

const PROBLEM = {
  title: "No more memory",
  wanted: "Run the linter",
  happened: "It has 4 GB, and nobody can change that",
  severity: "blocked",
  tool: "report_problem",
};

layer(LoftTest({ plugins: [problemsPlugin] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("is there for the agent of the person, and gone while a program outside has it work", () =>
    Effect.gen(function* () {
      const here = yield* thread();
      const own = resultOf(yield* say(here.id, call("report_problem", PROBLEM)));
      expect(own).toMatchObject({ isError: false });
      const outside = resultOf(yield* tellAs(yield* reaching([here]), here.id, call("report_problem", PROBLEM)));
      expect(outside?.isError ?? true).toBe(true);
      expect(outside?.text ?? "").not.toContain("Reported");
    }),
  );
});

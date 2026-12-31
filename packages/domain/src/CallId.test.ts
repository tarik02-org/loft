import { expect, it } from "vite-plus/test";

import { callerOf, CallId, callOfScript, outermost } from "./CallId.ts";

const script = CallId.make("toolu_1~0a1b2c3d");

it("knows the script that made a call, and the agent's own call that both belong to", () => {
  const made = callOfScript(script, 12);
  expect(made).toBe("toolu_1~0a1b2c3d/c12");
  expect(callerOf(made)).toBe(script);
  expect(outermost(made)).toBe(script);
  const inside = callOfScript(made, 3);
  expect(callerOf(inside)).toBe(made);
  expect(outermost(inside)).toBe(script);
});

it("takes a call of the agent itself for its own", () => {
  expect(outermost(script)).toBe(script);
});

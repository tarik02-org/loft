import { CallId } from "@loft/domain/CallId";
import { EngineSessionId } from "@loft/domain/Engine";
import { expect, it } from "vite-plus/test";

import { makeCallNames } from "./callNames.ts";

it("gives calls that are live its own names, and leaves all else as the engine said it", () => {
  const { live } = makeCallNames(EngineSessionId.make("00000000-0000-4000-9000-000000000001"));
  const told = live({ partial: null, tools: [{ callId: CallId.make("c"), name: "bash" }], isSummingUp: true });
  expect(told).toEqual({ partial: null, tools: [{ callId: "c~00000000", name: "bash" }], isSummingUp: true });
});

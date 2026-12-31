import { ModelId } from "@loft/domain/Model";
import { expect, it } from "vite-plus/test";

import { insteadName, untilWords } from "#/models/insteadWords.ts";

const HARBOR = ModelId.make("harbor/claude-opus-5-6");
const LIGHTHOUSE = ModelId.make("lighthouse/claude-opus-5-6");
const SOL = ModelId.make("harbor/gpt-6-sol");
const insteadOf = { model: HARBOR, engine: null, why: "No more", until: 5 };

it("names what a thread was given by what is another one of it", () => {
  const models = [{ id: HARBOR, name: "Claude Opus 5.6" }];
  expect(insteadName({ insteadOf, model: LIGHTHOUSE }, models)).toBe("harbor");
  expect(insteadName({ insteadOf, model: SOL }, models)).toBe("Claude Opus 5.6");
  expect(insteadName({ insteadOf, model: SOL }, [])).toBe("claude-opus-5-6");
  expect(insteadName({ insteadOf: { ...insteadOf, profile: "Careful" }, model: LIGHTHOUSE }, models)).toBe("Careful");
});

it("says that it is only tried again before a turn", () => {
  expect(untilWords(5, 6)).toBe("until the next message");
});

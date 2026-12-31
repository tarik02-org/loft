import { expect, it } from "vite-plus/test";

import { answerIn, cutTo } from "./ToolFacts.ts";

it("shows all of the text where a tool says nothing of it", () => {
  expect(answerIn("all\n\nExit code 3", {})).toBe("all\n\nExit code 3");
  expect(answerIn("(nothing)", { answer: { start: 0, end: 0 } })).toBe("");
});

it("keeps to a text of which only the beginning is left", () => {
  const text = "[note]\nПривіт 👋 all";
  const facts = { exitCode: 0, answer: { start: 7, end: text.length } };
  expect(answerIn(text, facts)).toBe("Привіт 👋 all");
  const kept = text.slice(0, 13);
  expect(answerIn(`${kept}[cut]`, cutTo(facts, kept.length))).toBe("Привіт");
  expect(answerIn("[no[cut]", cutTo(facts, 3))).toBe("");
  expect(cutTo(facts, 13).exitCode).toBe(0);
});

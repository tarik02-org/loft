import { describe, expect, it } from "@effect/vitest";

import { lookUp } from "./catalog.ts";
import { keptFor, lifetimesOf, retentionFor } from "./keptFor.ts";
import type { Retention } from "./keptFor.ts";

const MINUTE = 60_000;
const kept = (baseUrl: string, id: string, retention: Retention) => {
  const entry = lookUp(baseUrl, id)?.entry;
  return entry === undefined ? "unknown" : keptFor(entry, retention);
};

describe("how long a provider keeps what a model has read", () => {
  it("is five minutes or an hour with Anthropic, as it was asked for", () => {
    expect(
      (["short", "long"] as const).map((one) => kept("https://api.anthropic.com", "claude-opus-5-6", one)),
    ).toEqual([5 * MINUTE, 60 * MINUTE]);
  });
  it("is half an hour with OpenAI for models that say so, and unknown for older ones", () => {
    expect(["gpt-6.2-sol", "gpt-5.5"].map((id) => kept("https://api.openai.com/v1", id, "short"))).toEqual([
      30 * MINUTE,
      undefined,
    ]);
  });

  it("can be chosen where Pi knows of two, and only there", () => {
    const opus = lookUp("https://api.anthropic.com", "claude-opus-5-6")?.entry;
    const sol = lookUp("https://api.openai.com/v1", "gpt-6.2-sol")?.entry;
    expect([opus, sol].map((entry) => entry && lifetimesOf(entry))).toEqual([[5, 60], []]);
    expect([5, 60, 7, undefined].map((minutes) => opus && retentionFor(opus, minutes))).toEqual([
      "short",
      "long",
      undefined,
      undefined,
    ]);
  });
});

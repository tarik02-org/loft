import { expect, it } from "vite-plus/test";

import { catalog } from "./catalog.ts";

const GATEWAY = "https://cpa.example.com";
const facts = (id: string, baseUrl = GATEWAY) => catalog.find(baseUrl, id)[0];

it("knows a model by its name through any gateway, however the version is written", () => {
  const opus = facts("claude-opus-5-6");
  // As Anthropic lists it: https://platform.claude.com/docs/en/about-claude/models/overview
  expect(opus).toMatchObject({
    name: "Claude Opus 5.6",
    window: 1_000_000,
    longestAnswer: 128_000,
    takes: ["text", "image"],
    price: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5, tiers: [] },
    spoken: null,
  });
  expect(facts("anthropic/claude-opus-5.6")).toEqual(opus);
  expect(facts("Claude-Opus-5-6")).toEqual(opus);
});

it("does not take a model for another one with a name like it", () => {
  expect(facts("claude-opus-5-6-fast")).toBeUndefined();
  expect(facts("gpt-6-sol-2026-10-01")).toBeUndefined();
  expect(facts("claude-opus")).toBeUndefined();
  // Whoever `acme` is, the model is theirs.
  expect(facts("acme/claude-opus-5-6")).toBeUndefined();
  expect(facts("something-new")).toBeUndefined();
});

it("says nothing of a model that only others than its maker offer", () => {
  expect(facts("openai/gpt-oss-120b")).toBeUndefined();
});

it("has the limits and the protocol of the service itself, if it knows it", () => {
  const groq = facts("openai/gpt-oss-120b", "https://api.groq.com/openai/v1/");
  expect(groq).toMatchObject({
    window: 131_072,
    spoken: { protocol: "openai-completions", baseUrl: "https://api.groq.com/openai/v1" },
  });
  expect(groq?.price?.input).toBeGreaterThan(0);
});

it("has the well-known services to begin with, each with models that it can be spoken to about", () => {
  expect(catalog.presets.slice(0, 4).map(({ id }) => id)).toEqual(["anthropic", "openai", "google", "openrouter"]);
  expect(catalog.presets.map(({ id }) => id)).toEqual(expect.arrayContaining(["groq", "deepseek", "xai", "mistral"]));
  expect(catalog.presets.filter(({ baseUrl }) => /[{}]|^$/.test(baseUrl))).toEqual([]);
  expect(catalog.presets.find(({ id }) => id === "anthropic")).toEqual({
    id: "anthropic",
    name: "Anthropic",
    baseUrl: "https://api.anthropic.com",
    protocol: "anthropic-messages",
  });
});

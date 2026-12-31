import { expect, it } from "vite-plus/test";

import { modelsIn, variablesOf } from "./antigravity.ts";

const model = (modelId: string, name: string) => ({ modelId, name });
it("takes the models of one name together, each with how hard it can think", () => {
  expect(
    modelsIn([
      model("gemini-4-neon-low", "Gemini 4 Neon (Low)"),
      model("gemini-4-neon-high", "Gemini 4 Neon (High)"),
      model("claude-opus-5-6", "Claude Opus 5.6 (Thinking)"),
      model("gpt-oss-120b-medium", "GPT-OSS 120B (Medium)"),
      model("kimi-k2-turbo", "Kimi K2 Turbo"),
    ]),
  ).toEqual([
    { id: "gemini-4-neon", name: "Gemini 4 Neon", efforts: ["low", "high"], made: "google/gemini-4-neon" },
    { id: "claude-opus-5-6", name: "Claude Opus 5.6 (Thinking)", efforts: [] },
    { id: "gpt-oss-120b", name: "GPT-OSS 120B", efforts: ["medium"] },
    { id: "kimi-k2-turbo", name: "Kimi K2 Turbo", efforts: [] },
  ]);
});

it("has a home of its own, and no key that the machine has for something else", () => {
  expect(variablesOf("/account")).toMatchObject({
    HOME: "/account/home",
    AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1",
    GEMINI_API_KEY: "",
    GOOGLE_API_KEY: "",
    GOOGLE_APPLICATION_CREDENTIALS: "",
  });
});

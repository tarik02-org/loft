import { fauxAssistantMessage, fauxText, fauxThinking } from "@earendil-works/pi-ai/providers/faux";
import { expect, it } from "vite-plus/test";

import { liveOf, canRetry } from "./events.ts";

it("tells what the agent thinks, and nothing in the place of a thought that nobody may read", () => {
  const hidden = { ...fauxThinking("[Reasoning redacted]"), redacted: true };
  const { role, api, provider, model, usage, stopReason, timestamp } = fauxAssistantMessage("");
  const content = [hidden, fauxThinking("At noon?"), fauxText("Yes")];
  const message = { role, api, provider, model, usage, stopReason, timestamp, content };
  expect(liveOf({ generation: { attempt: 1, message } }).partial).toMatchObject({ thinking: "At noon?", text: "Yes" });
});

it("takes a progress update for words of the agent only from Anthropic's API", () => {
  const { role, provider, model, usage, stopReason, timestamp } = fauxAssistantMessage("");
  const call = { type: "toolCall" as const, id: "c1", name: "bash", arguments: {} };
  const from = (api: string) => {
    const content = [fauxThinking("Hm."), fauxThinking("I look."), call];
    const message = { role, api, provider, model, usage, stopReason, timestamp, content };
    return liveOf({ generation: { attempt: 1, message } }).partial;
  };
  expect(from("anthropic-messages")).toMatchObject({ text: "I look.", thinking: "Hm." });
  expect(from("openai-responses")).toMatchObject({ text: "", thinking: "Hm.I look." });
});

it("uses Pi's network failures only when the provider did not give a different cause", () => {
  const timedOut = fauxAssistantMessage("", { stopReason: "error", errorMessage: "Request timed out." });
  expect(canRetry(timedOut, undefined)).toBe(true);
  expect(canRetry(timedOut, "auth")).toBe(false);
});

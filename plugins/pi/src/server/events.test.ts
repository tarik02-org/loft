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

it("tells a progress update of Claude as words of the agent, once the call that it introduces has come", () => {
  const { role, api, provider, usage, stopReason, timestamp } = fauxAssistantMessage("");
  const call = { type: "toolCall" as const, id: "c1", name: "bash", arguments: {} };
  const live = (content: ReadonlyArray<ReturnType<typeof fauxThinking> | typeof call>, more: object = {}) => {
    const message = { role, api, provider, model: "claude-opus-5-6", stopReason, timestamp, content: [...content] };
    return liveOf({ generation: { attempt: 1, message: { ...message, usage: { ...usage, ...more } } } }).partial;
  };
  const update = fauxThinking("I look at the log.");
  expect(live([fauxThinking("Hm."), update])).toMatchObject({ text: "", thinking: "Hm.I look at the log." });
  expect(live([fauxThinking("Hm."), update, call])).toMatchObject({ text: "I look at the log.", thinking: "Hm." });
  expect(live([update, call])).toMatchObject({ text: "", thinking: "I look at the log." });
  expect(live([update, call], { reasoning: 0 })).toMatchObject({ text: "I look at the log.", thinking: "" });
});

it("uses Pi's network failures only when the provider did not give a different cause", () => {
  const timedOut = fauxAssistantMessage("", { stopReason: "error", errorMessage: "Request timed out." });
  expect(canRetry(timedOut, undefined)).toBe(true);
  expect(canRetry(timedOut, "auth")).toBe(false);
});

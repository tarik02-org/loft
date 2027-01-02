import { fauxAssistantMessage, fauxText, fauxThinking } from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it } from "vite-plus/test";

import { liveOf, canRetry } from "./events.ts";

it("tells what the agent thinks, and nothing in the place of a thought that nobody may read", () => {
  const hidden = { ...fauxThinking("[Reasoning redacted]"), redacted: true };
  const { role, api, provider, model, usage, stopReason, timestamp } = fauxAssistantMessage("");
  const content = [hidden, fauxThinking("At noon?"), fauxText("Yes")];
  const message = { role, api, provider, model, usage, stopReason, timestamp, content };
  expect(liveOf({ generation: { attempt: 1, message } }).partial).toMatchObject({ thinking: "At noon?", text: "Yes" });
});

describe("a progress update of Claude", () => {
  const { role, provider, usage, stopReason, timestamp } = fauxAssistantMessage("");
  const call = { type: "toolCall" as const, id: "c1", name: "bash", arguments: {} };
  const from = { api: "anthropic-messages", model: "claude-opus-5-6" };
  const live = (
    content: ReadonlyArray<ReturnType<typeof fauxThinking> | typeof call>,
    more: object = {},
    by = from,
  ) => {
    const message = { role, provider, stopReason, timestamp, content: [...content], ...by };
    return liveOf({ generation: { attempt: 1, message: { ...message, usage: { ...usage, ...more } } } }).partial;
  };
  const thought = fauxThinking("Hm.");
  const update = fauxThinking("I look at the log.");

  it("is words of the agent, once the call that it introduces has come", () => {
    expect(live([thought, update])).toMatchObject({ text: "", thinking: "Hm.I look at the log." });
    expect(live([thought, update, call])).toMatchObject({ text: "I look at the log.", thinking: "Hm." });
    expect(live([update, call])).toMatchObject({ text: "", thinking: "I look at the log." });
    expect(live([update, call], { reasoning: 0 })).toMatchObject({ text: "I look at the log.", thinking: "" });
  });

  it("is none in another protocol, where Pi says that nothing went to thinking if nobody said how much", () => {
    const by = { ...from, api: "openai-completions" };
    expect(live([thought, call], { reasoning: 0 }, by)).toMatchObject({ text: "", thinking: "Hm." });
  });

  it("goes by the model that answered, and not by the one that was asked for", () => {
    const alias = { ...from, model: "opus", responseModel: "claude-opus-5-6" };
    const other = { ...from, responseModel: "claude-opus-4-8" };
    expect(live([thought, update, call], {}, alias)).toMatchObject({ text: "I look at the log." });
    expect(live([thought, update, call], {}, other)).toMatchObject({ text: "" });
  });
});

it("uses Pi's network failures only when the provider did not give a different cause", () => {
  const timedOut = fauxAssistantMessage("", { stopReason: "error", errorMessage: "Request timed out." });
  expect(canRetry(timedOut, undefined)).toBe(true);
  expect(canRetry(timedOut, "auth")).toBe(false);
});

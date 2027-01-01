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

it("uses Pi's network failures only when the provider did not give a different cause", () => {
  const timedOut = fauxAssistantMessage("", { stopReason: "error", errorMessage: "Request timed out." });
  expect(canRetry(timedOut, undefined)).toBe(true);
  expect(canRetry(timedOut, "auth")).toBe(false);
});

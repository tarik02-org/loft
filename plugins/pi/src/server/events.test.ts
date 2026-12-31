import { fauxAssistantMessage, fauxText, fauxThinking } from "@earendil-works/pi-ai/providers/faux";
import { expect, it } from "vite-plus/test";

import { liveOf } from "./events.ts";

it("tells what the agent thinks, and nothing in the place of a thought that nobody may read", () => {
  const hidden = { ...fauxThinking("[Reasoning redacted]"), redacted: true };
  const { role, api, provider, model, usage, stopReason, timestamp } = fauxAssistantMessage("");
  const content = [hidden, fauxThinking("At noon?"), fauxText("Yes")];
  const message = { role, api, provider, model, usage, stopReason, timestamp, content };
  expect(liveOf({ generation: { attempt: 1, message } }).partial).toMatchObject({ thinking: "At noon?", text: "Yes" });
});

import { expect, it } from "vite-plus/test";

import { isOwn, namesIn, ownInput, ownName, updateIn } from "./updates.ts";
import type { Update } from "./updates.ts";

const told = (update: object) => updateIn({ sessionId: "s", update });

it("reads what the agent says and does, and nothing that Loft has no use for", () => {
  const word = { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hel" }, messageId: "m" };
  const used = { inputTokens: 1, outputTokens: 2, cachedReadTokens: 3, cachedWriteTokens: 4 };
  expect(told(word)).toEqual(word);
  expect(told({ sessionUpdate: "tool_call", toolCallId: "c", status: null })).toMatchObject({ toolCallId: "c" });
  expect(told({ sessionUpdate: "usage_update", used: 9, _meta: { antigravity: { turnUsage: used } } })).toMatchObject({
    used: 9,
    _meta: { antigravity: { turnUsage: used } },
  });
  expect(told({ sessionUpdate: "plan", entries: [] })).toBeUndefined();
  expect(updateIn(undefined)).toBeUndefined();
});

it("knows Loft's tools by the names that the agent has for them", () => {
  expect([isOwn("mcp_loft_tools_echo"), isOwn("mcp_other_tools_echo"), isOwn(undefined)]).toEqual([true, false, false]);
  expect([ownName("mcp_loft_tools_echo"), ownName("run_command")]).toEqual(["echo", "run_command"]);
  expect(ownInput({ of: "pears", toolSummary: "Echoing" })).toEqual({ of: "pears" });
});

const word = (messageId?: string): Update => ({
  sessionUpdate: "agent_message_chunk",
  content: { type: "text", text: "x" },
  ...(messageId === undefined ? {} : { messageId }),
});
const call = (toolCallId: string, status: string): Update => ({
  sessionUpdate: "tool_call_update",
  toolCallId,
  status,
});
it("knows what of a conversation the agent has for good", () => {
  expect(
    namesIn([
      word("m"),
      word(),
      call("c1", "completed"),
      call("c2", "failed"),
      { sessionUpdate: "usage_update", used: 1 },
    ]),
  ).toEqual(["m", "call:c1", "result:c1", "call:c2"]);
});

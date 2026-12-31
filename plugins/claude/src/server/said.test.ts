import { expect, it } from "vite-plus/test";

import { readKept, readSaid } from "./said.ts";

const TOTALS = { inputTokens: 1, outputTokens: 1, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 };
const RESULT = { type: "result", subtype: "success", is_error: false, modelUsage: { claude: TOTALS } };

it("tells a message that it has no use for from one that it knows and cannot read", () => {
  expect(readSaid(RESULT)).toMatchObject({ _tag: "Known", message: { type: "result" } });
  for (const message of [
    { type: "tool_progress" },
    { type: "system", subtype: "hook_started" },
    { type: "system" },
    "x",
    null,
  ]) {
    expect(readSaid(message)).toEqual({ _tag: "Unused" });
  }
  // Lines of other attachments are kept in between.
  expect(readKept({ type: "attachment", attachment: { type: "todo" } })).toEqual({ _tag: "Unused" });
});

it("says of what it cannot read which kind it is and where, and nothing of what is in it", () => {
  const { modelUsage: _, ...without } = RESULT;
  expect(readSaid(without)).toEqual({ _tag: "Broken", kind: "result", where: "modelUsage" });
  const wrong = { ...RESULT, modelUsage: { claude: { ...TOTALS, inputTokens: "a secret" } } };
  expect(readSaid(wrong)).toEqual({ _tag: "Broken", kind: "result", where: "modelUsage.claude.inputTokens" });
  expect(readSaid({ type: "system", subtype: "api_retry", attempt: 1 })).toMatchObject({
    _tag: "Broken",
    kind: "system/api_retry",
  });
  expect(readKept({ type: "attachment", attachment: { type: "queued_command" } })).toEqual({
    _tag: "Broken",
    kind: "attachment/queued_command",
    where: "attachment.source_uuid",
  });
});

const said = (...content: ReadonlyArray<object>) => ({ type: "assistant", uuid: "1", message: { id: "m", content } });
const streamed = (event: object) => ({ type: "stream_event", event });

it("passes over blocks and events of other kinds, but over none that it knows in another form", () => {
  const image = { type: "image", source: {} };
  expect(readSaid(said({ type: "text", text: "pears" }, image))).toMatchObject({
    message: { message: { content: [{ type: "text", text: "pears" }, { type: "other" }] } },
  });
  expect(readSaid(streamed({ type: "ping" }))).toMatchObject({ message: { event: { type: "other" } } });
  // A call that is not told would be waited for.
  const call = { type: "tool_use", id: "c", name: "quick", input: "none" };
  expect(readSaid(said({ type: "text", text: "pears" }, call))).toMatchObject({ _tag: "Broken", kind: "assistant" });
  expect(readSaid(streamed({ type: "message_start" }))).toMatchObject({ _tag: "Broken", kind: "stream_event" });
});

it("has text for what is only a text, and counts what is counted", () => {
  expect(readSaid({ type: "user", message: { content: "pears" } })).toMatchObject({
    message: { message: { content: [{ type: "text", text: "pears" }] } },
  });
  const result = { type: "tool_result", tool_use_id: "c", content: "plums" };
  expect(readSaid({ type: "user", message: { content: [result] } })).toMatchObject({
    message: { message: { content: [{ content: [{ type: "text", text: "plums" }] }] } },
  });
  const usage = { input_tokens: 3, output_tokens: null, cache_read_input_tokens: 5 };
  expect(readSaid(streamed({ type: "message_start", message: { usage } }))).toMatchObject({
    message: { event: { message: { usage: { input: 3, cacheRead: 5 } } } },
  });
});

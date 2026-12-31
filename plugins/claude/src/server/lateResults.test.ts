import type { SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";
import { CallId } from "@loft/domain/CallId";
import type { LateResult } from "@loft/engine/Engine";
import { expect, it } from "vite-plus/test";

import { lateEntries } from "./lateResults.ts";

const NOW = "2026-12-27T00:00:00.000Z";
const entry = (uuid: string, type: string, content: ReadonlyArray<object>, more: object = {}): SessionStoreEntry => ({
  type,
  uuid,
  message: { id: uuid, role: type, content },
  ...more,
});
const calls = (uuid: string, ids: ReadonlyArray<string>, more?: object) =>
  entry(
    uuid,
    "assistant",
    ids.map((id) => ({ type: "tool_use", id, name: "mcp__loft__echo", input: {} })),
    more,
  );
const answers = (uuid: string, id: string) =>
  entry(uuid, "user", [{ type: "tool_result", tool_use_id: id, content: "done" }]);
const says = (uuid: string) => entry(uuid, "user", [{ type: "text", text: "hello" }]);
const result = (id: string, more: Partial<LateResult> = {}): LateResult => ({
  callId: CallId.make(id),
  name: "echo",
  output: { text: `of ${id}` },
  isError: false,
  ...more,
});
const late = (entries: ReadonlyArray<SessionStoreEntry>, results: ReadonlyArray<LateResult>) =>
  lateEntries(
    entries.map((one, n) => ({ n, entry: one })),
    results,
    results.map((_, index) => `new-${index + 1}`),
    NOW,
  );

it("writes a result as the program would have, behind the line that called", () => {
  const origin = { cwd: "/work", sessionId: "s", version: "2.1.0", isSidechain: false, somethingElse: 1 };
  expect(late([says("1"), calls("2", ["c1"], origin)], [result("c1")])).toEqual([
    {
      type: "user",
      uuid: "new-1",
      timestamp: NOW,
      parentUuid: "2",
      sourceToolAssistantUUID: "2",
      cwd: "/work",
      sessionId: "s",
      version: "2.1.0",
      isSidechain: false,
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "c1", content: [{ type: "text", text: "of c1" }] }],
      },
    },
  ]);
});

it("says of a result that it failed, that it is empty, and has its images", () => {
  const images = [{ mimeType: "image/png" as const, bytes: new Uint8Array([1, 2, 3]) }];
  const [failed, seen] =
    late(
      [calls("1", ["c1", "c2"])],
      [result("c1", { output: { text: "" }, isError: true }), result("c2", { output: { text: "a pixel", images } })],
    )?.map(({ message }) => message) ?? [];
  expect(failed).toMatchObject({ content: [{ is_error: true, content: [{ text: "(no output)" }] }] });
  expect(seen).toMatchObject({
    content: [{ content: [{ text: "a pixel" }, { source: { media_type: "image/png", data: "AQID" } }] }],
  });
});

it("writes nothing unless it has just the results that the session waits for", () => {
  const waiting = [calls("1", ["c1", "c2"]), answers("2", "c1")];
  expect(late(waiting, [result("c2")])).toHaveLength(1);
  expect(late(waiting, [result("c1")])).toBeUndefined();
  expect(late(waiting, [result("c1"), result("c2")])).toBeUndefined();
  expect(late(waiting, [])).toBeUndefined();
  expect(late([says("1")], [result("c1")])).toBeUndefined();
  // It went on without that.
  expect(late([...waiting, says("3")], [result("c2")])).toBeUndefined();
});

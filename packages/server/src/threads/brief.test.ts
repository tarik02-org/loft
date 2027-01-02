import { CallId } from "@loft/domain/CallId";
import type * as Thread from "@loft/domain/Thread";
import type * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { inBrief } from "./brief.ts";

const LONG = "x".repeat(5000);
const callId = CallId.make("c");

/** An item as it is sent when a thread is opened. */
const sent = (content: Thread.ItemContent, parts: Thread.ItemHead["parts"] = []): Thread.ItemHead | undefined =>
  inBrief([
    {
      ordinal: 1,
      first: 1,
      state: "done",
      startedAt: 0,
      endedAt: 0,
      usage: {},
      isShared: false,
      context: null,
      items: [{ position: 1, createdAt: 0, content, parts }],
    },
  ])[0]?.items[0];
const calling = (given: Schema.JsonObject, more: Partial<Thread.AssistantItem> = {}) =>
  sent({
    _tag: "Assistant",
    text: "",
    thinking: "",
    toolCalls: [{ callId, name: "tool", arguments: given }],
    error: null,
    ...more,
  });
const givenIn = (item: Thread.ItemHead | undefined) =>
  item?.content._tag === "Assistant" ? item.content.toolCalls[0]?.arguments : undefined;

it("leaves of a call what its row says", () => {
  const item = calling({ description: "Run the tests", command: `make ${LONG}`, timeout: 600 });
  expect(item?.isBrief).toBe(true);
  expect(givenIn(item)).toEqual({
    description: "Run the tests",
    command: `make ${LONG}`.slice(0, 200),
    timeout: 600,
  });
});

const commandIn = (given: Schema.JsonObject) =>
  givenIn(calling({}, { toolCalls: [{ callId, name: "bash", arguments: given }] }))?.["command"];

it("leaves a command whole that has no description, as its row says all that it changes", () => {
  const command = `cat ${"a.ts ".repeat(60)}; git push`;
  expect(commandIn({ command })).toBe(command);
  expect(commandIn({ command, description: "Push it" })).toBe(command.slice(0, 200));
});

it("leaves of a list the names in it", () => {
  const questions = [{ name: "Which port", options: ["4400", LONG] }];
  expect(givenIn(calling({ questions }))).toEqual({
    questions: [{ name: "Which port", options: ["4400", LONG.slice(0, 40)] }],
  });
  const many = Array.from({ length: 500 }, (_, index) => `file ${index}`);
  expect(JSON.stringify(givenIn(calling({ many }))).length).toBeLessThan(1500);
});

it("leaves an answer as it is, and of a thought its beginning", () => {
  const item = calling({}, { text: LONG, thinking: LONG });
  expect(item?.content).toMatchObject({ text: LONG, thinking: LONG.slice(0, 200) });
});

it("leaves of a result how it went, and how many calls a script made", () => {
  const item = sent({
    _tag: "ToolResult",
    callId,
    name: "codemode",
    text: "all that it printed",
    exitCode: 3,
    isError: true,
    calls: [
      { callId: CallId.make("c/1"), name: "bash", input: "{}", state: "done", error: null },
      { callId: CallId.make("c/2"), name: "bash", input: "{}", state: "done", error: null },
    ],
  });
  expect(item).toMatchObject({ isBrief: true, content: { text: "", exitCode: 3, isError: true, calls: [] } });
  expect(item?.parts).toMatchObject([{ path: "/calls", count: 2 }]);
});

it("does not say of what is all there that there is more", () => {
  expect(calling({ command: "ls" })?.isBrief).toBeUndefined();
  expect(sent({ _tag: "User", text: LONG })).toMatchObject({ content: { text: LONG } });
  expect(sent({ _tag: "User", text: LONG })?.isBrief).toBeUndefined();
});

it("keeps line counts of shortened write and edit calls", () => {
  const written = sent({
    _tag: "Assistant",
    text: "",
    thinking: "",
    toolCalls: [
      {
        callId,
        name: "write",
        arguments: {
          path: "a.ts",
          content: Array.from({ length: 20 }, (_, i) => `line ${i} ${"x".repeat(15)}`).join("\n"),
        },
      },
    ],
    error: null,
  });
  const shared = "a".repeat(50);
  const edited = sent({
    _tag: "Assistant",
    text: "",
    thinking: "",
    toolCalls: [
      {
        callId,
        name: "edit",
        arguments: {
          path: "a.ts",
          edits: [{ oldText: `${shared} old\nsecond`, newText: `${shared} new\nsecond\nthird` }],
        },
      },
    ],
    error: null,
  });
  expect(written?.content._tag === "Assistant" ? written.content.toolCalls[0]?.changed : undefined).toEqual({
    added: 20,
    removed: 0,
  });
  expect(edited?.content._tag === "Assistant" ? edited.content.toolCalls[0]?.changed : undefined).toEqual({
    added: 2,
    removed: 1,
  });
});

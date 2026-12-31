import { CallId } from "@loft/domain/CallId";
import type * as Thread from "@loft/domain/Thread";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";

import { BrokenBlock } from "../src/components/glance/BlockBoundary.tsx";
import { commandsIn } from "@loft/client/thread/running";
import { turnOf, itemAt } from "@loft/client/testing/turns";

const calls = (...made: ReadonlyArray<Thread.ToolCall>): Thread.AssistantItem => ({
  _tag: "Assistant",
  text: "",
  thinking: "",
  toolCalls: made,
  error: null,
});
const bash = (callId: string, description?: string): Thread.ToolCall => ({
  callId: CallId.make(callId),
  name: "bash",
  arguments: { command: "pnpm test", ...(description === undefined ? {} : { description }) },
});
const result = (callId: string): Thread.ItemContent => ({
  _tag: "ToolResult",
  callId: CallId.make(callId),
  name: "bash",
  text: "",
  isError: false,
});

const retry = () => undefined;

it("says of a block that breaks which it is, and that it failed", () => {
  const drawn = renderToStaticMarkup(
    createElement(BrokenBlock, { title: "Pull requests", error: new Error("No answer"), retry }),
  );
  expect(drawn).toContain("Pull requests");
  expect(drawn).toContain("Failed");
});

it("knows the commands that have no result yet, by what they are for", () => {
  const items = [
    itemAt(1, { _tag: "User", text: "Do it" }),
    itemAt(2, calls(bash("one", "Build it"), bash("two", "Run the tests"), bash("three"))),
    itemAt(3, calls({ callId: CallId.make("four"), name: "read", arguments: { path: "a.ts" } })),
    itemAt(4, result("one")),
  ];
  const running = commandsIn([turnOf(items, { state: "running" })]);
  expect(running.map(({ callId, since }) => [callId, since])).toEqual([
    ["two", 2000],
    ["three", 2000],
  ]);
  expect(running[0]?.title).toBe("Run the tests");
  expect(running[1]?.title).toContain("pnpm");
  // One that was stopped has no results either.
  expect(commandsIn([turnOf(items, { state: "stopped" })])).toEqual([]);
});

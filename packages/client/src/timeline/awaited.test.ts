import { CallId } from "@loft/domain/CallId";
import { PluginId } from "@loft/domain/Plugin";
import { ThreadId } from "@loft/domain/Thread";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import { expect, it } from "vite-plus/test";

import { awaitedWords } from "#/timeline/awaited.ts";

const call = (tool: string): WaitsFor => ({ _tag: "Call", name: tool, since: 0, callId: CallId.make(tool), tool });
const helper: WaitsFor = { _tag: "Subagent", name: "Helper", since: 0, threadId: ThreadId.make("helper") };
const limit: WaitsFor = { _tag: "Limit", name: "Reset of the usage limit", since: 0, at: 1 };
const later: WaitsFor = {
  _tag: "OfPlugin",
  plugin: PluginId.make("automation"),
  id: "one",
  name: "Look again",
  since: 0,
  kind: "work",
};

it("says what a thread waits for, one kind after another and how many of each", () => {
  expect(awaitedWords([call("bash")])).toBe("a command");
  expect(awaitedWords([call("bash"), call("bash"), call("bash")])).toBe("3 commands");
  expect(awaitedWords([helper])).toBe("a subagent");
  expect(awaitedWords([call("bash"), call("tracker__find"), call("bash"), helper])).toBe(
    "2 commands, a call, and a subagent",
  );
  expect(awaitedWords([call("codemode")])).toBe("a script");
});

it("names what there is one of", () => {
  expect(awaitedWords([limit])).toBe("the reset of the usage limit");
  expect(awaitedWords([later, helper])).toBe("Look again and a subagent");
});

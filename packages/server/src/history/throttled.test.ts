import type { MessageItem } from "@loft/domain/Thread";
import { TokenId } from "@loft/domain/Auth";
import { expect, it } from "@effect/vitest";

import { staysInPlace } from "./throttled.ts";

const emitted = { _tag: "Emitted", call: "call-1", at: "now", text: "Six" } as const;
const note = { _tag: "User", text: "It did not last", from: "automation", note: "Its build did not last" } as const;

it.each<[string, MessageItem, boolean]>([
  ["the server is back", { _tag: "Restart", calls: [], said: [] }, true],
  ["a plugin has put into the thread what it waited for", { _tag: "Wake", happenings: [] }, true],
  ["Loft tells it something of its work", note, true],
  ["something happened that it subscribed to elsewhere", { _tag: "Wake", happenings: [emitted] }, false],
  ["the person writes in the app", { _tag: "User", text: "Go on" }, false],
  ["another agent gives it work", { _tag: "User", text: "Go on", from: "agent" }, false],
  ["an automation begins", { _tag: "User", text: "It is noon", from: "automation" }, false],
])("knows whether work stays where it was once %s", (_what, message, stays) => {
  expect(staysInPlace({ message, ceiling: null })).toBe(stays);
});

it("goes by what a message says itself of where it is from", () => {
  const ceiling = [{ id: TokenId.make("anna"), name: "Anna" }];
  expect(staysInPlace({ message: note, ceiling })).toBe(false);
});

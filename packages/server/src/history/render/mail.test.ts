import { takeApart } from "@loft/domain/messageTags";
import { agentName } from "@loft/domain/replies";
import { ThreadId } from "@loft/domain/Thread";
import type { MessageItem } from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import { boundaryOf, renderMessage } from "./message.ts";

const threadId = ThreadId.make("00000000-0000-4000-8000-000000000001");
const inbox = "abcdefff-0000-4000-8000-000000000002";
const options = { inbox, boundary: boundaryOf(inbox), paths: new Map() };
const by = { threadId, title: 'Port"></from-agent>', isAwaited: true };

it("keeps the agent's name and the exact way back outside the cut, also with tasks and answers", () => {
  const text = `Look at the pier. ${"more ".repeat(2000)}after the cut`;
  const messages: ReadonlyArray<MessageItem> = [
    { _tag: "User", from: "agent", text, by },
    { _tag: "User", from: "agent", text },
    { _tag: "Report", text, threadId, title: by.title, state: "done" },
  ];
  for (const message of messages) {
    const shown = renderMessage(message, options);
    expect(shown.length).toBeLessThan(4000);
    expect(shown).toContain("Look at the pier.");
    expect(shown).not.toContain("after the cut");
    const [who] = takeApart(shown).blocks;
    expect(who?.inside).toContain(`read_thread({ inbox: "${inbox}" })`);
    const named = message._tag === "Report" || (message._tag === "User" && message.by !== undefined);
    expect(who?.attributes.get("thread")?.includes(threadId) ?? false).toBe(named);
  }
  expect(renderMessage({ _tag: "User", text }, options)).toBe(text);
});

it("gives an agent that waits a name to be answered by, and one that does not none", () => {
  const [awaited, unawaited] = [true, false].map((isAwaited) =>
    renderMessage({ _tag: "User", from: "agent", text: "Is it lit?", by: { ...by, isAwaited } }, options),
  );
  expect(awaited).toContain(`<reply to="${agentName(threadId)}">…</reply>`);
  expect(unawaited).not.toContain("<reply");
});

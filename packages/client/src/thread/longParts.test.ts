import { ThreadId } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import type * as Rpc from "#/connection/rpc.ts";
import { headOf } from "#/testing/turns.ts";

/** What the server was asked for. It has another text than any that was seen here. */
const { asked, THERE } = vi.hoisted(() => ({ asked: new Array<unknown>(), THERE: "beginning, middle and end" }));
vi.mock("#/connection/rpc.ts", async (original) => ({
  ...(await original<typeof Rpc>()),
  loft: {
    "threads.content": (payload: unknown) =>
      Effect.sync(() => {
        asked.push(payload);
        return { mediaType: "text/plain", text: THERE };
      }),
  },
}));
beforeEach(() => {
  asked.length = 0;
});

const id = ThreadId.make("t");
const said = (text: string): Thread.AssistantItem => ({
  _tag: "Assistant",
  text,
  thinking: "",
  toolCalls: [],
  error: null,
});
const whole = "beginning, middle and END";
const item = headOf({
  position: 3,
  createdAt: 0,
  content: said("beginning"),
  parts: [{ path: "/text", mediaType: "text/plain", size: whole.length, count: null }],
});

it("copies the stored answer even if the live text had the same beginning and byte count", async () => {
  const { forgetParts, isCut, keepSaid, textOf, wholeText } = await import("#/thread/longParts.ts");
  const long = textOf(item, "beginning");
  expect(isCut(long)).toBe(true);
  keepSaid(id, item, said(whole));
  expect(await wholeText(id, long)).toBe(THERE);
  expect(asked).toEqual([{ threadId: id, position: 3, path: "/text" }]);

  keepSaid(id, item, said("beginning, middle"));
  expect(await wholeText(id, long)).toBe(THERE);
  expect(asked).toHaveLength(1);
  forgetParts(id);
});

it("takes nothing for the answer that was said about something else", async () => {
  const { keepSaid, textOf, wholeText } = await import("#/thread/longParts.ts");
  const other = headOf({ ...item, position: 4 });
  keepSaid(id, other, said("x".repeat(whole.length)));
  expect(await wholeText(id, textOf(other, "beginning"))).toBe(THERE);
  expect(asked).toEqual([{ threadId: id, position: 4, path: "/text" }]);
});

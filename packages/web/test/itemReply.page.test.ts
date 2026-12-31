import { agent, allHere, openApp, user } from "./app.ts";

import { citedBelow } from "@loft/domain/Mention";
import { comparable, quotedIn } from "@loft/domain/quotes";
import { fragmentId } from "@loft/domain/Reference";
import { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

const TEXT =
  "Yours to decide:\n\n1. Keep the **old** pier:\n   - Paint it\n   - Close it\n2. Move the lamp\n   - Paint it";

const app = await openApp(["harbour"], (server) => {
  server.answer("references.find", ({ threadId, place: { position }, words = "", nth = 0 }) => ({
    threadId,
    position,
    path: "/text",
    words,
    who: "agent" as const,
    at: 0,
    ...(quotedIn(comparable(TEXT), words, { wholeWords: false })[nth] ?? { start: 0, end: 0 }),
  }));
});

const items = () => allHere("main [data-said] li");
const replyTo = async (element: Element | null | undefined) => {
  element?.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" }));
  await app.press("Reply to this item");
};
const comments = () => allHere("main [aria-label^='Comment on: ']").map((one) => one.getAttribute("aria-label"));

it("cites the item of a list that is pointed at, by its own words and its own place", async () => {
  app.say("harbour", "idle", [user("What is left?"), agent(TEXT)]);
  await app.open("harbour");
  await app.sees("Move the lamp");
  expect(items()).toHaveLength(5);
  await replyTo(items()[0]?.querySelector("strong"));
  await app.until("the first quotation", () => comments().length === 1);
  // The same words are in the list above it, too.
  await replyTo(items()[4]);
  await app.until("the second quotation", () => comments().length === 2);
  expect(comments()).toEqual(["Comment on: Keep the old pier:", "Comment on: Paint it"]);

  app.send();
  await app.until("the message", () => app.server.asked("threads.send").length > 0);
  const { citations } = citedBelow(app.server.asked("threads.send")[0]?.message.text ?? "");
  const start = TEXT.lastIndexOf("Paint it");
  const place = { threadId: ThreadId.make("harbour"), position: 2, path: "/text", start, end: TEXT.length };
  expect(citations[1]?.id).toBe(fragmentId(place));
});

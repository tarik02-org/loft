import { agent, allHere, oneHere, openApp, user } from "./app.ts";

import { AttachmentId } from "@loft/domain/Attachment";
import { citedBelow, renderMention } from "@loft/domain/Mention";
import { comparable, quotedIn } from "@loft/domain/quotes";
import { fragmentId } from "@loft/domain/Reference";
import { ThreadId } from "@loft/domain/Thread";
import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { expect, it } from "vite-plus/test";

const TEXT =
  "> Asked yesterday\n\n**1.** Yours to decide:\n\n1. Keep the **old** pier:\n\n   - Paint it\n   - Close it\n2. Move the lamp\n   - Paint it";

const app = await openApp(["harbour", "idle", "running", "reply", "away"], (server) => {
  server.answer("files.again", () => [
    { id: AttachmentId.make("copy"), name: "plan.txt", mimeType: "text/plain", size: 1 },
  ]);
  server.answer("files.states", ({ ids }) =>
    ids.map((id) => ({ id, state: "Here" as const, size: 1, link: null, path: null })),
  );
  server.answer("references.read", ({ threadId, position, path, start, end }) => ({
    reference: { threadId, position, path, start, end, words: TEXT.slice(start, end), who: "agent", at: 0 },
    place: { _tag: "Text", position },
    nth: 0,
    isWhole: false,
    branchId: null,
  }));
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
const point = (element: Element | null | undefined) => {
  element?.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" }));
};
const replyTo = async (element: Element | null | undefined) => {
  point(element);
  await app.press("Reply to this item");
};
const comments = () => allHere("main [aria-label^='Comment on: ']").map((one) => one.getAttribute("aria-label"));

it("cites the item or paragraph that is pointed at, by its own words and its own place", async () => {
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

  const paragraph = oneHere("main [data-said] .prose > p");
  point(paragraph?.querySelector("strong"));
  await app.button("Reply to this item");
  point(oneHere("main [data-said] blockquote p"));
  await app.until("no reply on the quotation", () => oneHere('[aria-label="Reply to this item"]') === null);

  // A move over the margin's pseudo-element targets the paragraph itself.
  await replyTo(paragraph);
  await app.until("the paragraph", () => comments().length === 3);
  expect(comments()[2]).toBe("Comment on: 1. Yours to decide:");

  app.send();
  await app.until("the message", () => app.server.asked("threads.send").length > 0);
  const { citations } = citedBelow(app.server.asked("threads.send")[0]?.message.text ?? "");
  const start = TEXT.lastIndexOf("Paint it");
  const place = { threadId: ThreadId.make("harbour"), position: 2, path: "/text", start, end: TEXT.length };
  expect(citations[1]?.id).toBe(fragmentId(place));
});

it.each(["idle", "running"] as const)("keeps the caret after sending a reply while the agent is %s", async (state) => {
  app.say(state, state, [user("What is left?"), agent(TEXT)]);
  if (state === "running") {
    app.slowDown(state);
  }
  await app.open(state);
  await app.sees("Move the lamp");
  await replyTo(items()[4]);
  await app.fill("Comment on: Paint it", "In red");
  app.key("Enter");
  app.typeAtCaret("Or blue");
  await app.sees(state === "running" ? "Waits" : "Thinking");
  expect(app.written()).toBe("Or blue");
});

const changeTabs = async () => {
  const previous = document.activeElement;
  await app.open("away");
  await app.until(
    "the other editor",
    () => document.activeElement?.getAttribute("aria-label") === "Message" && document.activeElement !== previous,
  );
  const other = document.activeElement;

  await app.open("reply");
  await app.until(
    "the returning editor",
    () => document.activeElement?.matches("[contenteditable=true]") === true && document.activeElement !== other,
  );
};

it("returns to the caret in a quotation's comment after changing tabs", async () => {
  app.say("reply", "idle", [user("What is left?"), agent(TEXT)]);
  await app.open("reply");
  await app.sees("Move the lamp");
  await replyTo(items()[4]);

  const comment: TiptapEditorHTMLElement = await app.fill("Comment on: Paint it", "In red");
  comment.editor?.commands.setTextSelection(4);
  expect(document.getSelection()?.anchorOffset).toBe(3);

  await changeTabs();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Comment on: Paint it");
  expect(document.getSelection()?.anchorOffset).toBe(3);

  const thread = renderMention({ kind: "thread", id: "away", label: "away" });
  const file = renderMention({ kind: "attachment", id: "plan", label: "plan.txt" });
  const message: TiptapEditorHTMLElement = await app.fill("Message", `${thread} ${file} paint it blue`);
  await app.until("both mentions", () => message.querySelectorAll(".react-renderer").length === 2);

  const end = (message.editor?.state.doc.content.size ?? 0) - 1;
  message.editor?.commands.setTextSelection({ from: end - "it blue".length, to: end - " blue".length });
  expect(document.getSelection()?.toString()).toBe("it");

  await changeTabs();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Message");
  expect(document.getSelection()?.toString()).toBe("it");
});

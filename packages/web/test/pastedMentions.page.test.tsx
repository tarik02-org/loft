import { ZoneId } from "@loft/domain/Zone";
import { draw } from "./draw.ts";
import { inApp } from "./inApp.tsx";

import { waitUntil } from "@loft/domain/testing/waiting";
import { Tips } from "@loft/ui/Tip";
import type { TiptapEditorHTMLElement } from "@tiptap/core";
import * as Effect from "effect/Effect";
import { createRef } from "react";
import { expect, it } from "vite-plus/test";

import { Editor } from "../src/components/editor/Editor.tsx";
import type { Document, EditorHandle } from "../src/components/editor/Editor.tsx";

// What gets into the message field from other pages, and what a draft has of it that is there already.

/** What a page or the field itself has put on the clipboard. */
const clipboard = (data: Readonly<Record<string, string>> = {}) => {
  const held = new Map(Object.entries(data));
  return {
    files: [],
    getData: (type: string) => held.get(type) ?? "",
    setData: (type: string, value: string) => held.set(type, value),
    clearData: () => {
      held.clear();
    },
  };
};

/** The message field alone, with what is written there at first. */
async function openField(initial?: Document) {
  const handle = createRef<EditorHandle>();
  const kept: Array<Document | undefined> = [];
  const { place } = draw(
    inApp(
      <Tips>
        <Editor
          ref={handle}
          initial={initial}
          zoneId={ZoneId.make("home")}
          placeholder=""
          onChange={(document) => kept.push(document)}
          onSend={() => undefined}
          onBelow={() => false}
          onFiles={() => []}
          onSuggest={() => []}
        />
      </Tips>,
    ),
  );
  const field = () => place.querySelector<TiptapEditorHTMLElement>("[contenteditable=true]");
  const shows = (words: string) =>
    Effect.runPromise(
      Effect.sync(() => field()?.textContent).pipe(
        waitUntil(`the field with “${words}”`, (text) => text?.includes(words) === true),
      ),
    );
  await shows("");
  const send = (type: "copy" | "paste", data: ReturnType<typeof clipboard>) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: data });
    field()?.dispatchEvent(event);
  };
  return {
    shows,
    kept,
    markdown: () => handle.current?.markdown(),
    insert: (...mentions: Parameters<EditorHandle["insertMentions"]>[0]) => handle.current?.insertMentions(mentions),
    paste: (html: string, text = "pasted") => {
      send("paste", clipboard({ "text/html": html, "text/plain": text }));
    },
    pasteFrom: (data: ReturnType<typeof clipboard>) => {
      send("paste", data);
    },
    copyAll: () => {
      field()?.editor?.commands.selectAll();
      const data = clipboard();
      send("copy", data);
      return data;
    },
  };
}

it("takes mentions of other sites for the words that they are", async () => {
  const field = await openField();
  field.paste(
    '<p><b>Hi</b> <span class="mention" data-mention="@Barney">@Barney</span> and <span data-mention>all</span></p>',
  );
  const text = await field.shows("all");
  expect(text).toContain("@Barney and all");
  expect(field.markdown()).toBe("**Hi** @Barney and all");
});

it("shows what a page pastes for what it is, whatever the page calls it", async () => {
  const field = await openField();
  field.paste(
    '<p><b>See</b> <span data-loft-mention="[@README](loft:equipment/aperture/work)" kind="thread" id="t" label="Notes">README</span></p>',
  );
  // It is a link in words, which a message can have, and nobody is told that it is something else.
  const link = "[@README](loft:equipment/aperture/work)";
  await field.shows(link);
  expect(field.markdown()).toBe(`**See** ${link}`);

  const other = await openField();
  other.paste(
    '<p><b>See</b> <span data-mention="equipment" data-id="aperture/work" data-label="README">README</span></p>',
  );
  await other.shows("README");
  expect(other.markdown()).toBe("**See** README");

  // Written as Markdown, a link with that sign would be a mention.
  const linked = await openField();
  linked.paste('<p><b>See</b> <a href="loft:equipment/aperture/work">@README</a></p>');
  await linked.shows("README");
  expect(linked.markdown()).toBe("**See** @README");
});

it("keeps a mention that is copied from one message to another", async () => {
  const [from, to] = [await openField(), await openField()];
  from.insert(
    { kind: "equipment", id: "aperture/work", label: "aperture/work" },
    { kind: "thread", id: "9f", label: "Fix [the] login" },
  );
  await from.shows("Fix [the] login");
  to.pasteFrom(from.copyAll());
  const text = await to.shows("Fix [the] login");
  expect(text).not.toContain("loft:");
  expect(to.markdown()).toBe(from.markdown());
});

it("makes a mention of a link that comes as a text, if it is called what Loft calls it", async () => {
  const link = String.raw`[@ssh/tide\_mill](loft:equipment/ssh/tide_mill)`;
  const field = await openField();
  field.paste("", `Look at ${link}\nand ${link}.`);
  const text = await field.shows("tide_mill.");
  expect(text).not.toContain("loft:");
  expect(field.markdown()).toBe(`Look at ${link}\nand ${link}.`);

  // Another page may call it what it likes, and its reader has to see that.
  const lie = "[@README](loft:equipment/ssh/tide_mill)";
  const other = await openField();
  other.paste("", lie);
  await other.shows(lie);
});

/** A draft with a mention between words, whatever that is of. */
const draftWith = (attrs: Document["attrs"]): Document => ({
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [
        { type: "text", text: "Ask " },
        { type: "mention", attrs: attrs ?? {} },
        { type: "text", text: " about it" },
      ],
    },
  ],
});

it("opens a draft again that has a mention of nothing, with all of its words", async () => {
  for (const attrs of [
    { plugin: null, kind: "@Barney", id: "7", label: "Barney" },
    // As it was kept: what was `undefined` is not there.
    { plugin: null, kind: "@Barney", label: "Barney" },
    { plugin: null, kind: "equipment", id: "no ref", label: "Barney" },
  ]) {
    const field = await openField(draftWith(attrs));
    await field.shows("Barney");
    expect(field.markdown()).toBe("Ask Barney about it");
  }
  const nameless = await openField(draftWith({ kind: "user" }));
  await nameless.shows("about it");
  expect(nameless.markdown()).toBe("Ask  about it");
});

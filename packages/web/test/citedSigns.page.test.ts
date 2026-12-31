import { agent, allHere, oneHere, openApp, user } from "./app.ts";
import { typeInto } from "./draw.ts";

import { citedBelow, mentionsIn, renderMention } from "@loft/domain/Mention";
import type { Mention } from "@loft/domain/Mention";
import { fragmentId } from "@loft/domain/Reference";
import { ThreadId } from "@loft/domain/Thread";
import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

import { composers } from "@loft/client/message/composers";

// What a person says of something that they cite is written as the message is: with signs, and what these offer.

const app = await openApp(["tides", "harbour"]);
const WORDS = "Noon, at the pier";
const said: Mention = {
  kind: "message",
  id: fragmentId({ threadId: ThreadId.make("tides"), position: 2, path: "/text", start: 0, end: WORDS.length }),
  label: WORDS,
};
app.say("tides", "idle", [user("When is high water?"), agent(WORDS)]);

const message = () => oneHere('main [aria-label="Message"]');
const comment = () => oneHere(`main [aria-label="Comment on: ${WORDS}"]`);
const editorOf = (field: TiptapEditorHTMLElement | null) => field?.editor;
const write = (field: HTMLElement | null, text: string) => {
  flushSync(() => {
    field?.focus();
    if (field instanceof HTMLTextAreaElement) {
      typeInto(field, field.value + text);
    } else {
      editorOf(field)?.commands.insertContent(text);
    }
  });
};
const options = () => allHere("main [role=option]");
const offered = () => options().map(({ textContent }) => textContent);
/** Takes the thread that is called so, and not its project. */
const take = (name: string) => {
  flushSync(() => {
    options()
      .find(({ textContent }) => textContent.startsWith(name) && textContent.endsWith("thread"))
      ?.click();
  });
};
const sent = () => app.server.asked("threads.send").at(-1)?.message.text ?? "";

const cite = async () => {
  await app.open("tides");
  composers.current()?.insertCitations([said]);
  await app.until("the citation", () => comment() !== null);
};
const isWithin = () => comment()?.contains(document.activeElement) === true;

it("offers what a sign does in what is said of a citation, and sends what was chosen as a mention", async () => {
  await cite();
  write(comment(), "Leave staging");
  app.key("Enter", { on: comment(), shiftKey: true });
  app.key("Enter", { on: comment(), shiftKey: true });
  write(comment(), "@harb");
  await app.until("what is offered", () => offered().length > 0);
  expect(offered().every((one) => one.startsWith("harbour"))).toBe(true);
  // It closes the list, and one goes on writing there.
  app.key("Escape", { on: comment() });
  await app.until("no list", () => offered().length === 0);
  expect(isWithin()).toBe(true);
  write(comment(), " @harb");
  await app.until("what is offered for another sign", () => offered().length > 0);
  take("harbour");
  await app.until("the mention", () => offered().length === 0);
  expect(comment()?.textContent).not.toContain("loft:");
  app.key("Enter", { on: comment() });
  await app.until("the message", () => sent() !== "");
  const words = citedBelow(sent()).citations[0]?.comment ?? "";
  const [spokenOf] = mentionsIn(words);
  expect(spokenOf).toMatchObject({ label: "harbour" });
  expect(words).toBe(`Leave staging\n\n@harb ${spokenOf === undefined ? "" : renderMention(spokenOf)}`);
});

/** What a field has put on the clipboard. */
const clipboard = () => {
  const held = new Map<string, string>();
  return {
    files: [],
    getData: (type: string) => held.get(type) ?? "",
    setData: (type: string, value: string) => held.set(type, value),
    clearData: () => {
      held.clear();
    },
  };
};
const send = (field: HTMLElement | null, type: "cut" | "paste", data: ReturnType<typeof clipboard>) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: data });
  flushSync(() => {
    field?.dispatchEvent(event);
  });
};

it("keeps a mention that is taken from the text into what is said of a citation", async () => {
  await cite();
  write(message(), "@harb");
  await app.until("what is offered", () => offered().length > 0);
  take("harbour");
  await app.until("the mention", () => message()?.textContent.includes("harbour") === true);
  editorOf(message())?.commands.selectAll();
  const data = clipboard();
  send(message(), "cut", data);
  expect(data.getData("text/plain")).toContain("[@harbour](loft:");
  send(comment(), "paste", data);
  await app.until("the mention below", () => comment()?.textContent.includes("harbour") === true);
  expect(comment()?.textContent).not.toContain("loft:");
  await app.until("a text without it", () => message()?.textContent.includes("harbour") !== true);
});

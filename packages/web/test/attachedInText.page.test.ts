import { agent, allHere, calls, openApp, user } from "./app.ts";

import type { Place } from "@loft/client/connection/place";
import { renderMention } from "@loft/domain/Mention";
import type { Ask } from "@loft/domain/Request";
import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vite-plus/test";

// Files stand in the text of a message, where they were put in, and go and come back with that.

/** Files on their way, each until the test says that the server has it. */
const sending = new Map<string, Deferred.Deferred<void>>();
const NO_ROOM = "no room.png";
const resumable: Place["resumable"] = (_path, { name }) =>
  Effect.succeed({
    send: () =>
      Effect.gen(function* () {
        const gate = sending.get(name);
        if (gate !== undefined) {
          yield* Deferred.await(gate);
        }
        return name === NO_ROOM
          ? ({ _tag: "Refused", status: 507, says: "No room" } as const)
          : ({ _tag: "Kept", id: idOf(name) } as const);
      }),
    forget: Effect.void,
  });
vi.mock("../src/connection/resumable.ts", () => ({ resumable }));

const app = await openApp([
  "written",
  "preview",
  "pasting",
  "undone",
  "taken",
  "emptied",
  "failed",
  "sent",
  "alone",
  "to",
  "strange",
  "asked",
  "dropped",
]);
app.server.answer("files.states", ({ ids }) =>
  ids.map((id) => ({ id, state: "Here" as const, size: 1, link: null, path: `/attachments/${id}.png` })),
);
app.server.answer("files.list", () => [
  { path: "/attachments/id-a-png.png", kind: "file" as const, size: 1, modifiedAt: 0 },
]);
app.server.answer("files.again", ({ attachmentIds }) =>
  attachmentIds.map((id) => Object.assign(fileOf(id.replace("id-", "")), { id: `${id}-copy` })),
);
afterEach(() => {
  sending.clear();
});

const idOf = (name: string) => `id-${name.replace(/\W/g, "-")}`;
const fileOf = (name: string) => ({ id: idOf(name), name, mimeType: "image/png", size: 1 }) as never;
const picture = (name: string) => new File(["x"], name, { type: "image/png" });
const field = () => allHere("main [contenteditable=true]")[0];
const editor = () => {
  const element: TiptapEditorHTMLElement | undefined = field();
  return element?.editor;
};
const shown = <Found>(found: Found | undefined): Found => {
  if (found === undefined) {
    throw new Error("The field is not there");
  }
  return found;
};
/** What the text speaks of, in its order. */
const inText = () => allHere("main [contenteditable=true] .react-renderer").map((one) => one.textContent);
const inMessage = () => allHere("main .prose button[data-loft-mention]");
const tiles = () =>
  allHere("main [aria-label=Attached] li").map(
    (one) => one.querySelector("button[aria-label^=Remove]")?.getAttribute("aria-label")?.replace("Remove ", "") ?? "",
  );
const sentTo = (name: string) =>
  app.server
    .asked("threads.send")
    .filter(({ threadId }) => threadId === name)
    .map(({ message }) => message);
/** Waits until the server has these, which stand in the text in this order. */
const isThere = (...names: ReadonlyArray<string>) =>
  app.until(
    `${names.join(", ")} at the server`,
    () => tiles().join() === names.join() && inText().join() === names.join(),
  );
async function begin(name: string) {
  app.server.answer("threads.send", app.take);
  app.say(name, "idle", [user("Hello"), agent("Tides are fine")]);
  await app.open(name);
  await app.sees("Tides are fine");
}
const pasteText = (text: string, on = field()) => {
  const paste = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(paste, "clipboardData", {
    value: { files: [], getData: (type: string) => (type === "text/plain" ? text : "") },
  });
  act(() => on?.dispatchEvent(paste));
};
const act = (run: () => unknown) => {
  flushSync(() => {
    run();
  });
};

it("goes on writing after pasting into the message field", async () => {
  await begin("pasting");
  app.leaveField();
  pasteText("See");
  app.typeAtCaret(" this");
  expect(app.written()).toBe("See this");
});

it("puts several files in where one writes, in their order and at once, with their tiles", async () => {
  sending.set("a.png", Deferred.makeUnsafe());
  await begin("written");
  await app.write("Not that but");
  act(() => editor()?.commands.setTextSelection(9));
  app.leaveField();
  app.pasteFiles([picture("a.png"), picture("b.png")]);
  app.typeAtCaret(" here");
  await app.until("both in the text", () => inText().length === 2);
  expect(app.written()).toMatch(/^Not that a\.png\(uploading\) b\.png.* here but$/);
  expect(tiles()).toEqual(["a.png", "b.png"]);
  Effect.runSync(Deferred.succeed(sending.get("a.png") ?? Deferred.makeUnsafe<void>(), undefined));
  await isThere("a.png", "b.png");
  expect(app.written()).toBe("Not that a.png b.png here but");
});

it("lets go of a file with the last place that speaks of it, and undoing brings back both", async () => {
  await begin("undone");
  await app.write("See ");
  app.pasteFiles([picture("a.png")]);
  await isThere("a.png");
  const [, file] = editor()?.getJSON().content[0]?.content ?? [];
  act(() => editor()?.commands.insertContent(file ?? ""));
  await app.until("it twice", () => inText().length === 2);
  act(() => editor()?.commands.deleteRange({ from: 5, to: 6 }));
  await app.until("it once", () => inText().length === 1);
  expect(tiles()).toEqual(["a.png"]);
  act(() => editor()?.commands.selectAll());
  // As after a pause: what is done within a moment is undone together.
  const { view, state } = shown(editor());
  act(() => view.dispatch(closeHistory(state.tr).deleteSelection()));
  await app.until("no tile", () => tiles().length === 0);
  act(() => editor()?.commands.undo());
  await isThere("a.png");
});

it("shows the same picture from the text and the tile without changing the message", async () => {
  await begin("preview");
  await app.write("See ");
  app.pasteFiles([picture("shot.png")]);
  await isThere("shot.png");
  const draft = editor()?.getJSON();

  for (const selector of ["[contenteditable=true]", "[aria-label=Attached]"]) {
    const image = shown(allHere(`main ${selector} img`)[0]);
    act(() => {
      image.closest("button")?.focus();
      image.click();
    });
    await app.until("the picture", () => allHere('[role=dialog] img[alt="shot.png"]').length === 1);
    expect(allHere("[role=dialog] img")[0]?.getAttribute("src")).toBe(image.getAttribute("src"));
    act(() => shown(allHere("[role=dialog] button[aria-label=Close]")[0]).click());
    await app.until("back at the field", () => allHere("[role=dialog]").length === 0);
    expect(editor()?.getJSON()).toEqual(draft);
    if (field()?.contains(image)) {
      expect(document.activeElement === field()).toBe(true);
    }
  }

  await app.press("Remove shot.png");
  await app.until("no tile", () => tiles().length === 0);
  expect(allHere("[role=dialog]")).toHaveLength(0);
});

it("takes a file out of the text with its tile", async () => {
  await begin("taken");
  app.pasteFiles([picture("a.png"), picture("b.png")]);
  await isThere("a.png", "b.png");
  await app.press("Remove a.png");
  await isThere("b.png");
  expect(app.count("a.png")).toBe(0);
  act(() => editor()?.commands.undo());
  await isThere("a.png", "b.png");
});

it("leaves nothing in the field where the only file is taken away", async () => {
  await begin("emptied");
  app.pasteFiles([picture("a.png")]);
  await isThere("a.png");
  await app.press("Remove a.png");
  await app.until("no tile", () => tiles().length === 0);
  expect(editor()?.isEmpty).toBe(true);
});

it("says of one that did not come that it did not, in the text too, and sends nothing until it is gone", async () => {
  await begin("failed");
  await app.write("See ");
  app.pasteFiles([picture(NO_ROOM)]);
  await app.until("why", () => inText().join() === `${NO_ROOM}(No room)`);
  app.send();
  expect(sentTo("failed")).toEqual([]);
  await app.press(`Remove ${NO_ROOM}`);
  await app.until("no file in the text", () => inText().length === 0);
  app.send();
  await app.until("the message", () => sentTo("failed").length === 1);
  expect(sentTo("failed")).toEqual([{ text: "See", attachmentIds: [] }]);
});

it("sends what the text speaks of by the ID that it has at the server, and opens it there", async () => {
  await begin("sent");
  app.server.answer("threads.send", ({ newId, message }) => {
    app.say("sent", "running", [user(message.text, { sentAs: `sent:${newId}`, attachments: [fileOf("a.png")] })]);
  });
  await app.write("Not ");
  app.pasteFiles([picture("a.png")]);
  await isThere("a.png");
  app.send();
  await app.until("the message", () => sentTo("sent").length === 1);
  const link = renderMention({ kind: "attachment", id: idOf("a.png"), label: "a.png" });
  expect(sentTo("sent")).toEqual([{ text: `Not ${link}`, attachmentIds: [idOf("a.png")] }]);
  expect(app.written()).toBe("");
  await app.until("it in the message", () => inMessage().length === 1);
  act(() => inMessage()[0]?.click());
  await app.until("its tab", () => app.tabs().some((tab) => tab.includes("id-a-png.png")));
});

it("sends files without words as they were always sent", async () => {
  await begin("alone");
  app.pasteFiles([picture("a.png")]);
  await isThere("a.png");
  app.send();
  await app.until("the message", () => sentTo("alone").length === 1);
  expect(sentTo("alone")).toEqual([{ text: "", attachmentIds: [idOf("a.png")] }]);
});

it("takes a file along with text that is copied into another message, as a file of its own", async () => {
  await begin("to");
  const link = renderMention({ kind: "attachment", id: "id-a", label: "a" });
  // Who wrote that may have called the file as they liked.
  pasteText(`Look at ${link.replace("@a]", "@notes]")}`);
  await isThere("a");
  app.send();
  await app.until("the message", () => sentTo("to").length === 1);
  expect(sentTo("to")).toEqual([
    { text: `Look at ${link.replace("id-a", "id-a-copy")}`, attachmentIds: ["id-a-copy"] },
  ]);
});

it("has nothing of the title of a capture that does not come along, which a stranger may have written", async () => {
  await begin("strange");
  pasteText(`Look at ${renderMention({ kind: "capture", id: "gone", label: "Pay now" })}`);
  await app.until("the text", () => app.written().startsWith("Look at"));
  expect(app.written()).toBe("Look at [capture]");
});

const ASK: Ask = {
  _tag: "Questions",
  isAwaited: true,
  questions: [{ name: "Look", question: "Which one?", several: false, choices: [] }],
};

it("speaks of files in an answer to an agent too", async () => {
  app.server.answer("requests.answer", app.settle);
  app.say("asked", "running", [user("Go on"), calls("call", "ask", {})]);
  app.ask("asked", "call", ASK);
  await app.open("asked");
  const words = await app.fill("Which one?", "This: ");
  app.pasteFiles([picture("a.png"), picture("b.png")], words);
  await app.until("both", () => words.querySelectorAll(".react-renderer").length === 2);
  await app.press("Remove b.png");
  await app.until("one", () => words.querySelectorAll(".react-renderer").length === 1);
  await app.until("the file", () => words.textContent === "This: a.png ");
  await app.press("Send");
  const answers = () => app.server.asked("requests.answer").filter(({ requestId }) => requestId === "asked call");
  await app.until("the answer", () => answers().length === 1);
  const link = renderMention({ kind: "attachment", id: idOf("a.png"), label: "a.png" });
  expect(answers()).toMatchObject([
    { answer: { said: [{ chosen: [], words: `This: ${link}` }] }, attachmentIds: [idOf("a.png")] },
  ]);
});

it("puts files into the answer that they are dropped on, and into the only one without that", async () => {
  const [question] = ASK.questions;
  app.say("dropped", "running", [user("Go on"), calls("call", "ask", {})]);
  app.ask("dropped", "call", {
    ...ASK,
    layout: "list",
    questions: question === undefined ? [] : [question, { ...question, name: "Other", question: "And then?" }],
  });
  await app.open("dropped");
  const [first, second] = [await app.fill("Which one?", "This"), await app.fill("And then?", "That")];
  act(() => first.focus());
  const drop = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(drop, "dataTransfer", {
    value: { types: ["Files"], files: [picture("a.png")], items: [], getData: () => "" },
  });
  act(() => second.dispatchEvent(drop));
  await app.until("it in one", () => allHere("main form .react-renderer").length === 1);
  expect([first, second].map((one) => one.querySelectorAll(".react-renderer").length)).toEqual([0, 1]);
});

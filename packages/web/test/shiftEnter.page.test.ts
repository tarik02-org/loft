import { beOn, IPAD } from "./devices.ts";
import { oneHere, openApp } from "./app.ts";

import { beforeAll, beforeEach, expect, it } from "vite-plus/test";

// Enter on an iPad, with a keyboard and without one. There the editor lets the browser have an Enter first, and tells of
// one without Shift a moment later.

/** What lies over the page: the keyboard on the screen, or the bar that comes with a real one. */
const [KEYBOARD, BAR] = [420, 68.5];

let app: Awaited<ReturnType<typeof openApp>>;
let cover: (hidden: number) => void;
beforeAll(async () => {
  cover = beOn(IPAD);
  app = await openApp(["held", "screen", "taken off", "floating", "let go", "away", "code", "offered"]);
});
beforeEach(() => {
  cover(BAR);
});

const field = () => oneHere("main [contenteditable=true][aria-label=Message]");
const lines = () => [...(field()?.children ?? [])].map(({ textContent }) => textContent);
const sentTo = (name: string) =>
  app.server.asked("threads.send").flatMap(({ threadId, message }) => (threadId === name ? [message.text] : []));
/** Enter, with Shift if the keyboard says so. */
const enter = (shiftKey = false) => app.key("Enter", { on: field(), code: "Enter", keyCode: 13, shiftKey });
/** Shift itself, which the keyboard on the screen says nothing of. */
const holdShift = () => app.key("Shift", { on: field(), keyCode: 16, shiftKey: true });
const letGoOfShift = () => {
  field()?.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", keyCode: 16, bubbles: true, composed: true }));
};
async function writesIn(name: string, text: string) {
  await app.open(name);
  await app.until("its field", () => app.written() === "");
  app.focusMessage();
  await app.write(text);
}

it("begins a line with it, and sends with Enter alone", async () => {
  await writesIn("held", "one");
  holdShift();
  expect(enter(true)).toBe(true);
  letGoOfShift();
  await app.until("another line", () => lines().length === 2);
  await app.write("two");
  enter();
  await app.until("the message", () => sentTo("held").length > 0);
  expect(sentTo("held")).toEqual(["one\ntwo"]);
});

it("begins a line with the keyboard on the screen, also where that says Shift for a capital letter up next", async () => {
  cover(KEYBOARD);
  await writesIn("screen", "one");
  enter();
  await app.until("another line", () => lines().length === 2);
  await app.write("two");
  enter(true);
  await app.until("a third line", () => lines().length === 3);
  expect(sentTo("screen")).toEqual([]);
});

it("begins a line once the real keyboard is taken off", async () => {
  await writesIn("taken off", "one");
  holdShift();
  letGoOfShift();
  cover(KEYBOARD);
  enter();
  await app.until("another line", () => lines().length === 2);
  expect(sentTo("taken off")).toEqual([]);
});

it("takes a keyboard that lies over nothing for one on the screen, until a key tells of a real one", async () => {
  cover(KEYBOARD);
  await writesIn("floating", "one");
  enter();
  await app.until("another line", () => lines().length === 2);
  cover(0);
  enter();
  await app.until("a third line", () => lines().length === 3);
  expect(sentTo("floating")).toEqual([]);
  app.key("ArrowLeft", { on: field(), code: "ArrowLeft", keyCode: 37 });
  enter();
  await app.until("the message", () => sentTo("floating").length > 0);
});

it("does not take Shift for held once it was let go of, or the page was left with it", async () => {
  await writesIn("let go", "one");
  holdShift();
  letGoOfShift();
  enter(true);
  await app.until("the message", () => sentTo("let go").length > 0);
  await writesIn("away", "two");
  holdShift();
  window.dispatchEvent(new Event("blur"));
  enter(true);
  await app.until("the other message", () => sentTo("away").length > 0);
  expect([sentTo("let go"), sentTo("away")]).toEqual([["one"], ["two"]]);
});

it("opens a block of code with it, and leaves that again, as elsewhere", async () => {
  await writesIn("code", "```ts");
  holdShift();
  expect(enter(true)).toBe(true);
  await app.until("the block", () => field()?.querySelector("pre") !== null);
  expect(enter(true)).toBe(true);
  letGoOfShift();
  await app.until("a line below it", () => field()?.querySelector("pre + p") !== null);
  expect(sentTo("code")).toEqual([]);
});

it("takes what is offered with it, as with Enter alone", async () => {
  await writesIn("offered", "@floating");
  await app.until("what is offered", () => document.querySelector("[role=listbox] [role=option]") !== null);
  holdShift();
  expect(enter(true)).toBe(true);
  letGoOfShift();
  await app.until("a mention", () => field()?.querySelector("[data-node-view-wrapper]") !== null);
  expect(lines()).toHaveLength(1);
  expect(sentTo("offered")).toEqual([]);
});

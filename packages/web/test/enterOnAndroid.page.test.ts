import { ANDROID, beOn } from "./devices.ts";
import { oneHere, openApp } from "./app.ts";

import { beforeAll, expect, it } from "vite-plus/test";

// Enter in Chrome on Android. The editor leaves it to the browser there, and takes it from the line that comes of it.
// Only a real key has a `code`.

let app: Awaited<ReturnType<typeof openApp>>;
let cover: (hidden: number) => void;
beforeAll(async () => {
  cover = beOn(ANDROID);
  app = await openApp(["screen", "composed", "lowered", "real"]);
});

const field = () => oneHere("main [contenteditable=true][aria-label=Message]");
const lines = () => [...(field()?.children ?? [])].map(({ textContent }) => textContent);
const sentTo = (name: string) =>
  app.server.asked("threads.send").flatMap(({ threadId, message }) => (threadId === name ? [message.text] : []));
async function writesIn(name: string, text: string) {
  await app.open(name);
  await app.until("its field", () => app.written() === "");
  app.focusMessage();
  await app.write(text);
}
/** As the browser does it: the key first, and then another line in the page. */
function enter(key: KeyboardEventInit & { readonly key: string }) {
  app.key(key.key, { on: field(), ...key });
  const last = field()?.lastElementChild;
  const line = document.createElement("p");
  line.append(document.createElement("br"));
  last?.after(line);
  document.getSelection()?.collapse(line, 0);
}
/** What is sent by the button at last, after another line. */
async function sentWithTwoLines(name: string) {
  await app.until("another line", () => lines().length === 2);
  await app.write("two");
  await app.press("Send");
  await app.until("the message", () => sentTo(name).length > 0);
  return sentTo(name);
}

it("begins a line with the keyboard on the screen", async () => {
  await writesIn("screen", "one");
  cover(300);
  enter({ key: "Enter", code: "", keyCode: 13 });
  expect(await sentWithTwoLines("screen")).toEqual(["one\ntwo"]);
});

it("begins a line also where the key does not say which one it is", async () => {
  await writesIn("composed", "one");
  cover(300);
  enter({ key: "Unidentified", code: "", keyCode: 229 });
  expect(await sentWithTwoLines("composed")).toEqual(["one\ntwo"]);
});

it("begins a line where the keyboard makes the page lower and lies over nothing", async () => {
  await writesIn("lowered", "one");
  cover(0);
  enter({ key: "Enter", code: "", keyCode: 13 });
  expect(await sentWithTwoLines("lowered")).toEqual(["one\ntwo"]);
});

it("sends with a real keyboard", async () => {
  await writesIn("real", "one");
  cover(0);
  enter({ key: "Enter", code: "Enter", keyCode: 13 });
  await app.until("the message", () => sentTo("real").length > 0);
  expect(sentTo("real")).toEqual(["one"]);
});

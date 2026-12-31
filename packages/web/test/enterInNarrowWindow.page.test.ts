import { beOn, NARROW_WINDOW } from "./devices.ts";
import { oneHere, openApp } from "./app.ts";

import { beforeAll, expect, it } from "vite-plus/test";

// A window on a computer that is as narrow as a phone has a real keyboard.

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  beOn(NARROW_WINDOW);
  app = await openApp(["tides"]);
});

it("sends with Enter, and begins a line with Shift", async () => {
  await app.open("tides");
  app.focusMessage();
  await app.write("one");
  const field = oneHere("main [contenteditable=true][aria-label=Message]");
  app.key("Enter", { on: field, code: "Enter", keyCode: 13, shiftKey: true });
  await app.until("another line", () => field?.children.length === 2);
  await app.write("two");
  app.key("Enter", { on: field, code: "Enter", keyCode: 13 });
  await app.until("the message", () => app.server.asked("threads.send").length > 0);
  expect(app.server.asked("threads.send")).toMatchObject([{ message: { text: "one\ntwo" } }]);
});

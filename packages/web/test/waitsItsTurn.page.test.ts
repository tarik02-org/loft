import { CallId } from "@loft/domain/CallId";
import { ModelId } from "@loft/domain/Model";
import { ThreadId } from "@loft/domain/Thread";
import type { ThreadWaits } from "@loft/domain/WaitsFor";
import { expect, it } from "vite-plus/test";

import { oneHere, openApp } from "./app.ts";

const waiting = new Map<string, string>([
  ["tides", "Measure the tides"],
  ["charts", "Draw the charts"],
  ["lights", "Count the lights"],
]);
const since = Date.now() - 60_000;

const app = await openApp(["pilot", "queue", ...waiting.keys()], (server) => {
  server.answer("threads.waits", () =>
    [...waiting.keys()].map((id): ThreadWaits => ({
      threadId: ThreadId.make(id),
      waits: [{ _tag: "Turn", name: "its turn", since }],
    })),
  );
});
for (const [id, text] of waiting) {
  app.wait(id, { id: `task of ${id}`, at: since, content: { _tag: "User", text, from: "agent" } });
  app.know(id, {
    queuedAt: since,
    startedBy: { threadId: ThreadId.make("pilot"), callId: CallId.make(id), isAwaited: true },
  });
}
const of =
  (id: string) =>
  ({ threadId }: { readonly threadId: string }) =>
    threadId === id;

/** Of all rows that wait for their turn. */
const marks = () =>
  [...document.querySelectorAll("aside [role=img]")].filter(
    (mark) => mark.getAttribute("aria-label") === "Waiting for its turn",
  );

it("marks it in the sidebar, where its menu begins it", async () => {
  await app.open("pilot");
  await app.until("the marks", () => marks().length === waiting.size);
  app
    .besides("Settle lights")
    ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
  await app.press("Start now");
  await app.until("it to be asked for", () => app.server.asked("threads.goOn", of("lights")).length > 0);
  expect(app.server.asked("threads.goOn", of("lights"))).toHaveLength(1);
});

it("says of a thread that has not begun what it is to do and that it waits, and begins it", async () => {
  await app.open("tides");
  await app.sees("Measure the tides");
  await app.sees("Waiting for its turn");
  await app.sees("“pilot” runs 5 at a time.");
  // It is said once, and not above the field again.
  expect(oneHere("[data-waits-line]")).toBeNull();
  await app.press("Start now");
  await app.until("it to be asked for", () => app.server.asked("threads.goOn", of("tides")).length > 0);
  expect(app.server.asked("threads.goOn", of("tides"))).toHaveLength(1);
});

it("takes one out of the line", async () => {
  await app.open("charts");
  await app.press("Don't start");
  await app.until("it to be asked for", () => app.server.asked("threads.stop", of("charts")).length > 0);
  expect(app.server.asked("threads.stop", of("charts"))).toHaveLength(1);
});

it("says behind what a turn waits at its provider, and starts it past the limit", async () => {
  app.server.answer("threads.line", () => ({
    by: "provider",
    most: 1,
    atWork: [{ id: "pilot", title: "pilot" }],
    ahead: 2,
  }));
  app.say("queue", "running", []);
  app.know("queue", {
    slot: { model: ModelId.make("demo/echo"), state: "waits", turnFor: "person", since },
  });
  await app.open("queue");
  await app.sees("demo runs 1 at a time. At work: “pilot”. 2 ahead of it.");
  await app.press("Start now");
  await app.until("it to be asked for", () => app.server.asked("threads.startNow", of("queue")).length > 0);
  expect(app.server.asked("threads.goOn", of("queue"))).toEqual([]);
  expect(oneHere("[data-waits-line]")).toBeNull();
});

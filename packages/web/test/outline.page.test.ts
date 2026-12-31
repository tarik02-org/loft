import { agent, allHere, openApp, user } from "./app.ts";
import { leaveRoom } from "./layout.ts";

import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

// The lines beside a conversation, one for each message.

// Browsers tell of the first size of what is observed, and this page of none.
const { ResizeObserver: Silent } = globalThis;
globalThis.ResizeObserver = class extends Silent {
  readonly #tell: () => void;
  constructor(tell: ResizeObserverCallback) {
    super(tell);
    this.#tell = () => {
      tell([], this);
    };
  }
  override observe(element: Element) {
    super.observe(element);
    if (element.matches("[data-anchored-scroll]")) {
      window.queueMicrotask(this.#tell);
    }
  }
};

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["long", "keys", "narrow", "short"]);
});

const talk = (length: number) =>
  Array.from({ length }, (_, index) => [user(`Question ${index + 1}.`), agent(`Answer ${index + 1}.`)]).flat();
const lines = () => allHere("[role=toolbar][aria-label=Messages] button");
const labels = () => lines().map((line) => line.getAttribute("aria-label"));
const inSight = () =>
  lines().flatMap((line) => (line.hasAttribute("aria-current") ? [line.getAttribute("aria-label")] : []));
/** As the keyboard comes to one. */
const focus = (line: HTMLElement | undefined) => {
  flushSync(() => {
    line?.focus();
  });
};

/** Presses a key where the focus is, and answers with what has it then. */
const press = (key: string) => {
  flushSync(() => {
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });
  return document.activeElement?.getAttribute("aria-label");
};

it("has a line for each message, also those that are not read yet, and leads there", async () => {
  leaveRoom(80);
  app.say("long", "idle", talk(60));
  app.tellInPages("long", 20);
  await app.open("long");
  await app.comesIntoSight("Answer 60.");
  await app.until("the lines", () => lines().length === 60);
  expect(app.countRows()).toBeLessThan(80);
  expect(labels()[0]).toBe("Question 1.");
  await app.until("those in sight", () => inSight().at(-1) === "Question 60.");
  expect(inSight()).not.toContain("Question 40.");
  const [, , third] = lines();
  focus(third);
  expect(app.count("Answer 3.")).toBe(1);
  third?.click();
  await app.comesIntoSight("Question 3.");
  await app.until("another place", () => inSight().includes("Question 3."));
});

it("moves from line to line with the keys", async () => {
  leaveRoom(80);
  app.say("keys", "idle", talk(12));
  await app.open("keys");
  await app.until("the lines", () => lines().length === 12);
  focus(lines()[0]);
  expect([press("ArrowDown"), press("End"), press("ArrowDown"), press("ArrowUp"), press("Home")]).toEqual([
    "Question 2.",
    "Question 12.",
    "Question 12.",
    "Question 11.",
    "Question 1.",
  ]);
});

it("is not there without room beside the text, nor for a few messages", async () => {
  leaveRoom(20);
  app.say("narrow", "idle", talk(10));
  await app.open("narrow");
  await app.comesIntoSight("Answer 10.");
  expect(app.server.asked("threads.outline", ({ threadId }) => threadId === "narrow")).toEqual([]);
  leaveRoom(80);
  app.say("short", "idle", talk(3));
  await app.open("short");
  await app.until("the outline", () =>
    app.server.asked("threads.outline").some(({ threadId }) => threadId === "short"),
  );
  expect(lines()).toEqual([]);
});

import { agent, openApp, user } from "./app.ts";

import { afterEach, beforeAll, expect, it, vi } from "vite-plus/test";

// When somebody has seen what they would otherwise be notified of: that a page is open is not enough.

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["opened", "watched", "left-open"]);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const told = (what: "seen" | "inSight", name: string) =>
  app.server.asked(`notifications.${what}`, ({ threadIds }) => threadIds[0] === name).length;
const move = () => {
  window.dispatchEvent(new Event("pointermove"));
};
/** Somebody opens a thread, and has seen what is there. */
const open = async (name: string) => {
  app.say(name, "idle", [user("Hello."), agent("An answer.")]);
  move();
  await app.open(name);
  await app.until("that it is seen", () => told("seen", name) > 0);
};
/** Its agent asks something, and the page shows it. */
const asks = async (name: string, question: string) => {
  app.ask(name, "call", {
    _tag: "Questions",
    questions: [{ name: "Harbor", question, choices: [], several: false }],
    isAwaited: true,
  });
  await app.sees(question);
};

it("counts a thread as seen that somebody opens", async () => {
  await open("opened");
  expect([told("seen", "opened"), told("inSight", "opened")]).toEqual([1, 0]);
});

it("has what comes while somebody is there wait until they do something", async () => {
  await open("watched");
  await asks("watched", "Which harbor is meant?");
  await app.until("that somebody is there", () => told("inSight", "watched") === 1);
  expect(told("seen", "watched")).toBe(1);
  move();
  await app.until("that it is seen", () => told("seen", "watched") === 2);
});

it("does not take a page for seen where nobody did anything for minutes, until somebody does", async () => {
  await open("left-open");
  const now = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => now + 3 * 60_000);
  await asks("left-open", "Is anybody there?");
  expect(told("seen", "left-open")).toBe(1);
  move();
  await app.until("that it is seen", () => told("seen", "left-open") === 2);
  // It would have been said before that.
  expect(told("inSight", "left-open")).toBe(0);
});

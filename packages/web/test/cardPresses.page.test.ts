import { PHONE, sizePage } from "./page.ts";
import { agent, calls, openApp, user } from "./app.ts";

import { DEAF } from "@loft/client/finding/deaf";
import type { Ask } from "@loft/domain/Request";
import { flushSync } from "react-dom";
import { beforeAll, beforeEach, expect, it } from "vite-plus/test";

// A press on a card that asks for leave counts only if it was meant for what is under the finger.

let app: Awaited<ReturnType<typeof openApp>>;
const now = performance.now.bind(performance);
let isLater = 0;
/** What the clock of the page says while it stands. */
let stands: number | undefined;
const passes = (milliseconds: number) => {
  if (stands === undefined) {
    isLater += milliseconds;
  } else {
    stands += milliseconds;
  }
};
/** Has only so much time pass meanwhile as the test says: a busy machine may take longer for one tap than one is deaf. */
const quickly = async (taps: () => Promise<void>) => {
  stands = performance.now();
  await taps();
  isLater = stands - now();
  stands = undefined;
};
beforeAll(async () => {
  performance.now = () => stands ?? now() + isLater;
  sizePage(PHONE);
  app = await openApp([
    "tapped twice",
    "pushed down",
    "refused twice",
    "while writing",
    "has room",
    "tapped blindly",
    "declines",
  ]);
});
beforeEach(() => {
  app.server.answer("requests.answer", app.settle);
});

const ask: Ask = {
  _tag: "Approval",
  action: { kind: "tool.call", target: "harbor/publish", detail: "Version 2" },
  asked: {
    by: [{ kind: "policy", name: "Careful" }],
    lines: [{ _tag: "Tools", category: "write" }],
    steps: [[{ _tag: "Tool", tool: "harbor/publish" }]],
  },
};
const asks = async (name: string) => {
  app.say(name, "running", [user("Publish it"), calls("call", "publish", {})]);
  app.ask(name, "call", ask);
  await app.open(name);
  await app.button("Allow");
  passes(DEAF);
};
const answersTo = (name: string) =>
  app.server
    .asked("requests.answer")
    .flatMap(({ requestId, answer }) => (requestId === `${name} call` ? [answer._tag] : []));
/** With a finger, where a key or a screen reader has no `detail`. */
const tap = async (name: string) => {
  const button = await app.button(name);
  flushSync(() => {
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
  });
};

it("gives no leave by the second of two taps on “For longer…”, wherever the buttons are by then", async () => {
  const name = "tapped twice";
  await asks(name);
  await quickly(async () => {
    await tap("For longer…");
    expect((await app.button("For longer…")).getAttribute("aria-expanded")).toBe("true");
    await tap("Allow");
    passes(DEAF - 100);
    await tap("Allow");
  });
  expect(answersTo(name)).toEqual([]);
  passes(DEAF);
  await tap("Allow");
  await app.until("the answer", () => answersTo(name).length === 1);
  expect(answersTo(name)).toEqual(["Approved"]);
});

it("takes no press on a card that something above has just pushed down", async () => {
  const name = "pushed down";
  await asks(name);
  await quickly(async () => {
    app.say(name, "running", [agent("The tide is high"), agent("And it stays so")]);
    await app.sees("And it stays so");
    await tap("Allow");
  });
  expect(answersTo(name)).toEqual([]);
  passes(DEAF);
  await tap("Allow");
  await app.until("the answer", () => answersTo(name).length === 1);
});

it("does not refuse by the second of two taps on “Decline…”", async () => {
  const name = "refused twice";
  await asks(name);
  await quickly(async () => {
    await tap("Decline…");
    await tap("Decline");
  });
  expect(answersTo(name)).toEqual([]);
  passes(DEAF);
  await tap("Decline");
  await app.until("the answer", () => answersTo(name).length === 1);
  expect(answersTo(name)).toEqual(["Declined"]);
});

it("leaves the focus in the message field, or that would fold and the card move under the finger", async () => {
  const name = "while writing";
  await asks(name);
  app.focusMessage();
  const button = await app.button("For longer…");
  const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true, detail: 1 });
  button.dispatchEvent(press);
  // A browser gives the focus to what is pressed, unless it is told not to.
  expect(press.defaultPrevented).toBe(true);
});

it("has the sentence for longer only once it is opened, below why it asks, and keeps no room for it before", async () => {
  await asks("has room");
  expect(app.count("until tonight")).toBe(0);
  const why = "Careful";
  expect(app.count(why)).toBe(1);
  await tap("For longer…");
  await app.sees("until tonight");
  expect(app.count(why)).toBe(1);
  passes(DEAF);
  await tap("For longer…");
  await app.misses("until tonight");
});

it("gives no leave to whoever goes on tapping quickly as the card comes", async () => {
  const name = "tapped blindly";
  await asks(name);
  await quickly(async () => {
    await tap("For longer…");
    for (let taps = 0; taps < 6; taps += 1) {
      passes(DEAF - 100);
      await tap("Allow");
    }
  });
  expect(answersTo(name)).toEqual([]);
  passes(DEAF);
  await tap("Allow");
  await app.until("the answer", () => answersTo(name).length === 1);
});

it("has “Back” before “Decline”, which is not to come where “Decline…” was", async () => {
  await asks("declines");
  await tap("Decline…");
  await app.button("Back");
  const foot = (await app.button("Back")).parentElement;
  expect([...(foot?.querySelectorAll("button") ?? [])].map(({ textContent }) => textContent)).toEqual([
    "For longer…",
    "Back",
    "Decline",
  ]);
});

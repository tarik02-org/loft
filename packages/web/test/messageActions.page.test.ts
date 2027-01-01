import { PHONE, sizePage } from "./page.ts";
import { agent, oneHere, openApp, user } from "./app.ts";

import type { ThreadId } from "@loft/domain/Thread";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

const question = "When is high water?";
const answer = "At noon today.";
const reference = (threadId: ThreadId, position: number) => {
  const words = position === 1 ? question : answer;
  return {
    threadId,
    position,
    path: "/text",
    words,
    start: 0,
    end: words.length,
    who: position === 1 ? "person" : "agent",
    at: 0,
  } as const;
};

const app = await openApp(["tides", "harbour", "pier"], (server) => {
  server.answer("references.find", ({ threadId, place }) => reference(threadId, place.position));
  server.answer("references.read", ({ threadId, position }) => ({
    reference: reference(threadId, position),
    place: { _tag: "Text", position },
    nth: 0,
    isWhole: true,
    branchId: null,
  }));
});

for (const [thread, words] of [
  ["tides", question],
  ["harbour", answer],
] as const) {
  it(`replies to and forwards the whole message under “${words}”`, async () => {
    app.say(thread, "idle", [user(question), agent(answer)]);
    await app.open(thread);
    await app.sees(answer);
    const action = (label: string) =>
      app.rowSaying(words)?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    const reply = action("Reply");
    const forward = action("Forward…");
    expect(reply).toBeTruthy();
    expect(forward).toBeTruthy();
    flushSync(() => reply?.click());
    await app.until("the comment on the whole message", () => oneHere(`[aria-label="Comment on: ${words}"]`) !== null);
    flushSync(() => forward?.click());
    await app.until(
      "the message to forward",
      () => oneHere('[role=dialog] [aria-label="What is forwarded"]')?.textContent.includes(words) === true,
    );
    await app.press("Cancel");
  });
}

it("focuses the message during a tap on Cite on a phone and keeps focus as the menu closes", async () => {
  sizePage(PHONE);
  app.say("pier", "idle", [user(question), agent(answer)]);
  await app.open("pier");
  await app.sees(answer);
  await app.press("More for this message");
  const cite = await app.button("Cite");
  cite.focus();
  app.server.withhold("references.find");
  const field = oneHere('main [aria-label="Message"]');
  expect(field).toBeTruthy();

  flushSync(() => {
    cite.click();
    expect(document.activeElement === field).toBe(true);
  });

  await app.until("the menu to close", () => oneHere('[role="menu"]') === null);
  expect(document.activeElement === field).toBe(true);

  app.server.giveNow("references.find");
  await app.until("the comment on the answer", () => oneHere(`[aria-label="Comment on: ${answer}"]`) !== null);
});

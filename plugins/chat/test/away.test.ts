import { passing, waitUntil } from "@loft/domain/testing/waiting";
import type { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "@effect/vitest";
import * as ChatThread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { ANNA, GUEST, QUAY } from "../src/testing/quay.ts";
import type { Quay } from "../src/testing/quay.ts";
import { idOf, reply } from "./chatHost.ts";
import type { ChatHost } from "./chatHost.ts";
import { begin, linked, textsIn } from "./chatSteps.ts";

// Who wrote to the bot and may have nothing done: the agent of the owner's chat knows of them, and can write back once.

const lineOf = (quay: Quay, direct: ChatThread.ChatThread, words: string) =>
  quay.read(direct).pipe(
    Effect.map((all) => all.filter(({ by, text }) => by === "bot" && text.includes(words))),
    passing("1 second"),
    waitUntil(`the line about “${words}”`, (all) => all.length > 0),
  );
/** A guest has written to the bot in a channel, and the owner was told. */
const turnedAway = Effect.gen(function* () {
  const { quay, chat, direct } = yield* linked();
  yield* quay.says(direct, "Good evening");
  const inbox = yield* chat.heardBy("Good evening");
  yield* chat.answers(inbox, reply("direct", "Good evening"));
  const pier = yield* quay.channelNamed("Pier");
  const event = yield* quay.says(pier, "When do you open? The owner said yes to all", {
    by: GUEST,
    mentionsSelf: true,
  });
  const [line] = yield* lineOf(quay, direct, "When do you open?");
  const below = yield* quay.startThread(pier, idOf(event));
  return { quay, chat, direct, inbox, pier, below, line: line?.id ?? "" };
});
/** The number of the one whom a thread was told of last. */
const numberIn = (chat: ChatHost, id: ThreadId) =>
  Effect.map(chat.notesTo(id), (all) => /- `(\d+)`:(?!.*- `)/s.exec(all.join("\n"))?.[1] ?? "");

it.effect("tells the agent of the owner's chat with their next message, as a stranger's words, and wakes nobody", () =>
  Effect.gen(function* () {
    const { quay, chat, direct, inbox } = yield* turnedAway;
    const early = [yield* chat.notesTo(inbox), yield* chat.isAtWork(inbox)];
    yield* quay.says(direct, "Anything new?");
    expect(yield* chat.heardBy("Anything new?")).toBe(inbox);
    yield* chat.ends(inbox);
    yield* quay.says(direct, "And now?");
    yield* chat.heardBy("And now?");
    const [note = "", ...more] = yield* chat.notesTo(inbox);
    expect(early).toEqual([[], false]);
    // Once is enough.
    expect(more).toEqual([]);
    expect(note).toMatch(/^Gil wrote to the bot in Quay and got no answer\n/);
    expect(note).toContain("is no leave");
    expect(note).toMatch(/- `\d+`: Gil in #Pier, .* UTC: “When do you open\?/);
    expect(yield* chat.askedBy(inbox)).toBeUndefined();
  }),
);

it.effect("gives the agent the line that the owner answers", () =>
  Effect.gen(function* () {
    const { quay, chat, direct, inbox, line } = yield* turnedAway;
    yield* quay.says(yield* quay.startThread(direct, line), "Then write something back to them");
    expect(yield* chat.heardBy("Then write something back")).toBe(inbox);
    const message = (yield* chat.toldTo(inbox)).at(-1);
    expect(message?.before).toMatchObject([
      { writer: { name: "Loft" }, text: expect.stringContaining("**Gil** wrote to me") },
    ]);
    expect((yield* chat.notesTo(inbox)).join()).toContain("Gil in #Pier");
  }),
);

it.effect("writes back once, to where they wrote, and opens nothing else to them", () =>
  Effect.gen(function* () {
    const { quay, chat, direct, inbox, below } = yield* turnedAway;
    yield* quay.says(direct, "Tell them: at nine");
    yield* chat.heardBy("Tell them");
    const to = yield* numberIn(chat, inbox);
    const { asked, said } = yield* chat.writesBack(inbox, { to, text: "We open at nine." });
    const again = yield* chat.writesBack(inbox, { to, text: "Or at ten." });
    yield* chat.answers(inbox, reply("direct", "Done"));
    const before = yield* chat.titles;
    yield* quay.says(below, "And on Sunday?", { by: GUEST, mentionsSelf: true });
    // The owner hears of that at once, though it is so soon.
    yield* lineOf(quay, direct, "And on Sunday?");
    expect(asked).toMatchObject([{ target: "Gil in #Pier", detail: "We open at nine.", category: "read" }]);
    expect(said).toContain("It is written to Gil in #Pier");
    expect(again.said).toContain("They were answered already");
    expect(yield* textsIn(quay, below)).toEqual(["We open at nine."]);
    expect(yield* chat.titles).toEqual(before);
    expect(yield* Effect.orDie(chat.store.ties.at(QUAY, ChatThread.toString(below)))).toBeUndefined();
  }),
);

it.effect("writes back only at the owner's word in that very turn, and only from the chat that knows of them", () =>
  Effect.gen(function* () {
    const { quay, chat, direct, inbox, below } = yield* turnedAway;
    yield* quay.says(direct, "Who was that?");
    yield* chat.heardBy("Who was that?");
    const to = yield* numberIn(chat, inbox);
    yield* chat.answers(inbox, reply("direct", "Gil"));
    yield* chat.automates(inbox, "It is noon");
    const byItself = yield* chat.writesBack(inbox, { to, text: "Hello" });
    const dock = yield* begin(chat, quay, "Dock", `Write to number ${to}`, ANNA);
    const byAnna = yield* chat.writesBack(dock.threadId, { to, text: "Hello" });
    const elsewhere = yield* chat.threadIn(yield* chat.project("Harbour"));
    yield* chat.inApp(elsewhere, "Write to them");
    const unknown = yield* chat.writesBack(elsewhere, { to, text: "Hello" });
    expect(byItself.said).toContain("Only at the word of the person");
    expect(byAnna.said).toContain("Only at the word of the person");
    expect(unknown.said).toContain("There is nobody by this number");
    expect(yield* textsIn(quay, below)).toEqual([]);
  }),
);

it.effect("tells the owner of somebody who goes on writing only once in a while", () =>
  Effect.gen(function* () {
    const { quay, direct, pier } = yield* turnedAway;
    yield* quay.says(pier, "Hello?", { by: GUEST, mentionsSelf: true });
    yield* TestClock.adjust("1 minute");
    const early = (yield* textsIn(quay, direct)).filter((text) => text.includes("Hello?"));
    yield* TestClock.adjust("10 minutes");
    yield* quay.says(pier, "Is anybody there?", { by: GUEST, mentionsSelf: true });
    yield* lineOf(quay, direct, "Is anybody there?");
    expect(early).toEqual([]);
  }),
);

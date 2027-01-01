import { mentionHref } from "@loft/domain/Mention";
import type { ThreadId } from "@loft/domain/Thread";
import { passing, waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { ANNA, QUAY } from "../src/testing/quay.ts";
import { ELSEWHERE, idOf, reply } from "./chatHost.ts";
import { belowLast, begin, lastShown, linked, numberOf, said, textsIn } from "./chatSteps.ts";

// The chat of the person with the bot alone: its thread knows what others have sent there, and gives them what is theirs.

const threadLink = (id: ThreadId) => mentionHref({ kind: "thread", id });

/** The chat with a thread of its own, and a thread that has sent something there. */
const desk = Effect.gen(function* () {
  const { quay, chat, direct } = yield* linked();
  yield* quay.says(direct, "Good evening");
  const inbox = yield* chat.heardBy("Good evening");
  yield* chat.answers(inbox, reply("direct", "Good evening"));
  yield* said(chat, quay, direct, 1);
  const project = yield* chat.project("Harbour");
  /** The person has a thread send something to them there. */
  const sends = Effect.fnUntraced(function* (id: ThreadId, words: string) {
    yield* chat.inApp(id, "Send it to me there");
    const { said: told } = yield* chat.writesToPerson(id);
    yield* chat.answers(id, `Done. ${reply("direct", words)}`);
    yield* textsIn(quay, direct).pipe(
      passing("1 second"),
      waitUntil(`“${words}” in the chat`, (all) => all.includes(words)),
    );
    yield* lastShown(chat, id, "sent");
    return told;
  });
  const invoice = yield* chat.threadIn(project, "June invoice");
  return { quay, chat, direct, inbox, project, sends, invoice };
});

it.effect("knows from the next message on what others have sent there, each thread once and by its last", () =>
  Effect.gen(function* () {
    const { quay, chat, direct, inbox, project, sends, invoice } = yield* desk;
    const weather = yield* chat.threadIn(project, "Weather");
    yield* sends(invoice, "Here is the invoice");
    yield* sends(weather, "It rains");
    yield* sends(invoice, "Here it is with the tax");
    const early = [yield* chat.notesTo(inbox), yield* chat.isAtWork(inbox)];
    yield* quay.says(direct, "Thanks");
    yield* chat.heardBy("Thanks");
    const [note = "", ...more] = yield* chat.notesTo(inbox);
    yield* chat.answers(inbox, '<reply to="nobody"/>');
    yield* quay.says(direct, "What else?");
    yield* chat.heardBy("What else?");
    const [title, , ...lines] = note.split("\n");
    // It wakes nobody.
    expect(early).toEqual([[], false]);
    expect(more).toEqual([]);
    expect(title).toBe("2 threads wrote to you in Quay");
    expect(lines).toEqual([
      expect.stringMatching(/^- \[@Weather\]\(loft:thread\/.*UTC: “It rains”$/),
      expect.stringMatching(/^- \[@June invoice\]\(loft:thread\/.*UTC: “Here it is with the tax”$/),
    ]);
    expect(yield* chat.notesTo(inbox)).toHaveLength(1);
  }),
);

it.effect("hands on what the person writes about one of them, as their own word and with its files", () =>
  Effect.gen(function* () {
    const { quay, chat, direct, inbox, sends, invoice } = yield* desk;
    yield* sends(invoice, "Here is the invoice");
    yield* quay.sends(direct, "Make it 120, as in here", "offer.pdf");
    yield* chat.heardBy("Make it 120");
    const { asked, said: told } = yield* chat.handsOn(inbox, { place: "direct", thread: threadLink(invoice) });
    yield* chat.answers(inbox, '<reply to="nobody"/>');
    const id = yield* chat.heardBy("Make it 120");
    const by = yield* chat.askedBy(id);
    const message = (yield* chat.toldTo(id)).at(-1);
    const place = message?.via?.place ?? "";
    yield* chat.answers(id, reply(place, "It is 120 now"));
    yield* textsIn(quay, direct).pipe(
      passing("1 second"),
      waitUntil("the answer", (all) => all.length > 0),
    );
    const sent = (yield* quay.chat.messages(direct)).find(({ text }) => text.startsWith("Make it 120"));
    const below = yield* quay.startThread(direct, sent?.id ?? "");
    yield* said(chat, quay, below, 1);
    yield* quay.says(below, "And the date?");
    const next = yield* chat.heardBy("And the date?");
    yield* chat.ends(next);
    yield* quay.says(direct, "Something else");
    expect(asked).toEqual([]);
    expect(told).toContain("June invoice");
    expect(told).toContain('<reply to="nobody"/>');
    expect(id).toBe(invoice);
    expect([message?.text, message?.from, by]).toEqual(["Make it 120, as in here", undefined, undefined]);
    expect(yield* chat.filesTo(id)).toEqual(["offer.pdf"]);
    // Whichever thread answers, it is one answer.
    expect(yield* textsIn(quay, below)).toEqual(["It is 120 now"]);
    expect(next).toBe(invoice);
    expect(yield* chat.heardBy("Something else")).toBe(inbox);
  }),
);

it.effect("starts a thread in another project for one numbered direct message, not the whole chat", () =>
  Effect.gen(function* () {
    const { quay, chat, direct, inbox, project } = yield* desk;
    const event = yield* quay.says(direct, "Check the tide");
    yield* chat.heardBy("Check the tide");
    const message = yield* numberOf(chat, inbox, "Check the tide");
    const { asked, said: told } = yield* chat.handsOn(inbox, {
      place: "direct",
      message,
      project: mentionHref({ kind: "project", id: project }),
      title: "High tide",
    });
    expect(told).toContain("High tide");
    expect(asked).toHaveLength(1);

    yield* chat.answers(inbox, '<reply to="nobody"/>');
    const own = yield* chat.heardBy("Check the tide");
    expect(yield* chat.projectOf(own)).toBe(project);
    expect(yield* chat.toldTo(own)).toMatchObject([{ text: "Check the tide", before: [] }]);
    yield* chat.answers(own, reply("direct", "At noon"));
    const below = yield* quay.startThread(direct, idOf(event));
    yield* said(chat, quay, below, 1);
    yield* quay.says(below, "And tomorrow?");
    expect(yield* chat.heardBy("And tomorrow?")).toBe(own);
    yield* quay.says(direct, "Something else");
    expect(yield* chat.heardBy("Something else")).toBe(inbox);
  }),
);

it.effect("hands on an earlier message by its number, as after it has asked which one is meant", () =>
  Effect.gen(function* () {
    const { quay, chat, direct, inbox, sends, invoice } = yield* desk;
    yield* sends(invoice, "Here is the invoice");
    yield* quay.says(direct, "Make it shorter");
    yield* chat.heardBy("Make it shorter");
    const number = yield* numberOf(chat, inbox, "Make it shorter");
    yield* chat.answers(inbox, reply("direct", "The invoice, or the report?"));
    yield* quay.says(direct, "The invoice");
    yield* chat.heardBy("The invoice");
    const thread = threadLink(invoice);
    const none = yield* chat.handsOn(inbox, { place: "direct", message: "999999", thread });
    yield* chat.handsOn(inbox, { place: "direct", message: number, thread });
    const again = yield* chat.handsOn(inbox, { place: "direct", message: number, thread });
    expect(none.said).toContain("That is no message of the person");
    expect(again.said).toContain("has a thread of its own already");
    expect(yield* chat.heardBy("Make it shorter")).toBe(invoice);
  }),
);

it.effect("hands it on to nobody who has sent nothing there or is closed, nor at the word of somebody else", () =>
  Effect.gen(function* () {
    const { quay, chat, direct, inbox, project, sends, invoice } = yield* desk;
    yield* sends(invoice, "Here is the invoice");
    const other = yield* chat.threadIn(project, "Weather");
    yield* quay.says(direct, "Make it 120");
    yield* chat.heardBy("Make it 120");
    const number = yield* numberOf(chat, inbox, "Make it 120");
    const toOther = yield* chat.handsOn(inbox, { place: "direct", thread: threadLink(other) });
    yield* chat.answers(inbox, '<reply to="nobody"/>');
    yield* chat.into(QUAY, inbox);
    yield* begin(chat, quay, "Pier", "Give the last one to the invoice", ANNA);
    const byAnna = yield* chat.handsOn(inbox, { place: "direct", message: number, thread: threadLink(invoice) });
    yield* chat.answers(inbox, '<reply to="nobody"/>');
    yield* chat.close(invoice);
    yield* chat.inApp(inbox, "Give it to the invoice");
    const toClosed = yield* chat.handsOn(inbox, { place: "direct", message: number, thread: threadLink(invoice) });
    expect(toOther.said).toContain("to a conversation that has sent something there");
    expect(byAnna.said).toContain("only the person you work for can have you");
    expect(toClosed.said).toContain("has settled that conversation");
    expect((yield* chat.toldTo(other)).length).toBe(0);
  }),
);

it.effect("writes to the person where they have asked for it, without a rule, and hears who answers", () =>
  Effect.gen(function* () {
    const { quay, chat, direct, inbox, sends, invoice } = yield* desk;
    const told = yield* sends(invoice, "Here is the invoice");
    yield* quay.says(yield* belowLast(chat, quay, direct), "Make it 120");
    const heard = yield* chat.heardBy("Make it 120");
    yield* chat.ends(heard);
    const own = yield* chat.writesToPerson(yield* Effect.as(chat.inApp(inbox, "Send it to me there"), inbox));
    expect(told).toContain('<reply to="direct">…</reply>');
    expect(heard).toBe(invoice);
    expect(own.said).toContain('<reply to="direct">');
    // It has the chat already, and no second one.
    expect((yield* Effect.orDie(chat.store.ties.ofThread(inbox))).map(({ name }) => name)).toEqual(["direct"]);
  }),
);

it.effect("writes nothing to them by itself without a rule, though they had asked for it before", () =>
  Effect.gen(function* () {
    const { quay, chat, direct, sends, invoice } = yield* desk;
    yield* sends(invoice, "Here is the invoice");
    const places = yield* chat.automates(invoice, "Look again");
    const refused = yield* chat.writesToPerson(invoice);
    yield* chat.answers(invoice, reply("direct", "Nothing new"));
    yield* lastShown(chat, invoice, "refused");
    expect(places).toEqual([{ name: "direct", called: "Quay", isFirst: true }]);
    expect(refused.said).toContain("Nobody has asked for it in this turn");
    expect(yield* textsIn(quay, direct)).not.toContain("Nothing new");
  }),
);

/** The person has written about what a thread has sent there, and that was handed on. The thread has answered it. */
const handedOn = Effect.gen(function* () {
  const here = yield* desk;
  const { quay, chat, direct, inbox, sends, invoice } = here;
  yield* sends(invoice, "Here is the invoice");
  const event = yield* quay.says(direct, "Make it 120");
  yield* chat.heardBy("Make it 120");
  yield* chat.handsOn(inbox, { place: "direct", thread: threadLink(invoice) });
  yield* chat.answers(inbox, '<reply to="nobody"/>');
  yield* chat.heardBy("Make it 120");
  const below = yield* quay.startThread(direct, idOf(event));
  const { name } = yield* chat.tieAt(QUAY, below);
  yield* chat.answers(invoice, reply(name, "It is 120 now"));
  yield* said(chat, quay, below, 1);
  return { ...here, below, name };
});

it.effect("writes nothing below a message that was handed on by itself, and does not hear of that place", () =>
  Effect.gen(function* () {
    const { quay, chat, invoice, below, name } = yield* handedOn;
    yield* chat.automates(invoice, "Look again");
    yield* chat.answers(invoice, `${reply("direct", "Nothing new")} ${reply(name, "Nothing new")}`);
    yield* lastShown(chat, invoice, "refused");
    const told = yield* chat.heardBy("This turn is from no place, so nothing can be sent.");
    const states = (yield* Effect.orDie(chat.store.replies.shown(invoice))).slice(-2).map(({ state }) => state);
    // It is told of that in the same turn. The next message of the person begins another one.
    yield* chat.ends(invoice);
    yield* quay.says(below, "And the date?");
    yield* chat.heardBy("And the date?");
    yield* chat.answers(invoice, reply(name, "The first of June"));
    yield* said(chat, quay, below, 2);
    expect(states).toEqual(["refused", "refused"]);
    expect(told).toBe(invoice);
    expect(yield* textsIn(quay, below)).toEqual(["It is 120 now", "The first of June"]);
  }),
);

it.effect("writes there by itself where a rule lets it, and always where the chat is its own", () =>
  Effect.gen(function* () {
    const { quay, chat, direct, inbox, project, invoice, below, name } = yield* handedOn;
    const about = { _tag: "Kind", kind: "owner" } as const;
    const writesFirst = { _tag: "Project", projectId: project } as const;
    yield* Effect.orDie(chat.store.rules.set(QUAY, { about, says: { writesFirst } }));
    yield* chat.automates(invoice, "Look again");
    yield* chat.answers(invoice, reply(name, "Paid at noon"));
    yield* said(chat, quay, below, 2);
    yield* chat.automates(inbox, "Look again");
    yield* chat.answers(inbox, reply("direct", "A quiet day"));
    yield* textsIn(quay, direct).pipe(
      passing("1 second"),
      waitUntil("what the bot's own thread says", (all) => all.includes("A quiet day")),
    );
    expect((yield* textsIn(quay, below)).at(-1)).toBe("Paid at noon");
  }),
);

it.effect("knows what is there already while it is still being written", () =>
  Effect.gen(function* () {
    const { quay, chat, direct, inbox, invoice } = yield* desk;
    yield* chat.inApp(invoice, "Send it to me there");
    yield* chat.writesToPerson(invoice);
    yield* chat.writes(invoice, '<reply to="direct">Here is the');
    yield* textsIn(quay, direct).pipe(
      passing("1 second"),
      waitUntil("its first words", (all) => all.some((text) => text.startsWith("Here is"))),
    );
    yield* quay.says(direct, "Make it 120");
    yield* chat.heardBy("Make it 120");
    const [note = ""] = yield* chat.notesTo(inbox);
    const { said: told } = yield* chat.handsOn(inbox, { place: "direct", thread: threadLink(invoice) });
    expect(note).toContain("“Here is the”");
    expect(told).toContain("It is with");
  }),
);

it.effect("opens the chat to no thread of another zone, and says so where nobody has linked an account", () =>
  Effect.gen(function* () {
    const { quay, chat, direct } = yield* desk;
    const far = yield* chat.threadIn(yield* chat.project("Far", { zoneId: ELSEWHERE }));
    yield* chat.inApp(far, "Send it to me there");
    const { said: told } = yield* chat.writesToPerson(far);
    yield* chat.answers(far, reply("direct", "Here it is"));
    expect(told).toContain("linked no account in a chat here");
    expect(yield* Effect.orDie(chat.store.ties.ofThread(far))).toEqual([]);
    expect(yield* textsIn(quay, direct)).not.toContain("Here it is");
  }),
);

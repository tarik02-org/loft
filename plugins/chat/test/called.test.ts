import { passing, waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import type { ChatThread } from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";

import { ANNA, ROBIN, ME } from "../src/testing/quay.ts";
import type { Quay } from "../src/testing/quay.ts";
import { reply } from "./chatHost.ts";
import { begin, linked, said, saidIn, textsIn, together } from "./chatSteps.ts";

// Whom an answer calls: people whom the person has given the agent as a mention, but not at the word of others, and by a
// tag of its own whoever has written where the answer goes.

const linkTo = (label: string, id: string) => `[@${label}](loft:contacts/person/${id})`;
const ANNA_K = linkTo("Anna", "anna");
/** A thread with a place, in which the person has spoken of Anna, and of Bo, whom the service does not know. */
const desk = Effect.gen(function* () {
  const { quay, chat } = yield* linked();
  const pier = yield* begin(chat, quay, "Pier", "Who paints the pier?");
  yield* chat.answers(pier.threadId, reply(pier.name, "I ask"));
  yield* said(chat, quay, pier.place, 1);
  const words = `Tell ${ANNA_K} and ${linkTo("Bo", "bo")} there to paint it`;
  yield* chat.inApp(pier.threadId, words);
  return { quay, chat, ...pier };
});

/** Once the last that the bot has said there is this. */
const called = (quay: Quay, place: ChatThread, text: string) =>
  textsIn(quay, place).pipe(
    passing("1 second"),
    waitUntil(`“${text}”`, (all) => all.at(-1) === text),
  );

it.effect("calls whom the person has given it as a mention, and names all others", () =>
  Effect.gen(function* () {
    const { quay, chat, place, threadId, name } = yield* desk;
    const whole = `Look, ${ANNA_K}, ${linkTo("Bo", "bo")}, ${linkTo("Mira", "me")} and @Gil, paint it`;
    // It grows sign by sign, and half a link is none yet.
    yield* chat.writes(threadId, `<reply to="${name}">${whole.slice(0, 20)}`);
    yield* textsIn(quay, place).pipe(
      passing("1 second"),
      waitUntil("its first words", (all) => all.at(-1)?.startsWith("Look, ") === true),
    );
    yield* chat.writes(threadId, `<reply to="${name}">${whole.slice(0, ANNA_K.length + 8)}`);
    yield* chat.answers(threadId, reply(name, whole));
    const texts = yield* called(quay, place, "Look, <@u-anna>, @Bo, @Mira and @Gil, paint it");
    expect(texts).toHaveLength(2);
    expect(yield* quay.notified).toEqual([ANNA]);
  }),
);

it.effect("calls nobody else where the answer grows in what the service shows of the agent at work", () =>
  Effect.gen(function* () {
    const { quay, chat, direct } = yield* linked();
    yield* quay.says(direct, "Good evening");
    const threadId = yield* chat.heardBy("Good evening");
    yield* chat.inApp(threadId, `Speak of ${ANNA_K}`);
    yield* chat.writes(threadId, '<reply to="direct">Look');
    yield* chat.answers(threadId, reply("direct", `Look, ${ANNA_K} and ${linkTo("Mira", "me")}`));
    const texts = yield* said(chat, quay, direct, 2);
    expect(texts.at(-1)).toBe("Look, <@u-anna> and @Mira");
    expect(yield* quay.notified).toEqual([ANNA]);
  }),
);

it.effect("calls nobody at the word of somebody else, though it knows them", () =>
  Effect.gen(function* () {
    const { quay, chat, place, threadId, name } = yield* desk;
    yield* chat.answers(threadId, "Done");
    yield* quay.says(place, "Call Anna once more", { by: ANNA });
    yield* chat.heardBy("once more");
    yield* chat.answers(threadId, reply(name, `Here is ${ANNA_K}`));
    const texts = yield* said(chat, quay, place, 2);
    expect(texts.at(-1)).toBe("Here is @Anna");
    expect(yield* quay.notified).toEqual([]);
  }),
);

it.effect("calls them too where the chat was away as it was said, and the server ended meanwhile", () =>
  Effect.gen(function* () {
    const { quay, chat, place, threadId, name } = yield* desk;
    yield* quay.away(true);
    yield* chat.answers(threadId, reply(name, `${ANNA_K} and ${linkTo("Mira", "me")}, paint it`));
    yield* Effect.orDie(chat.store.replies.pending(threadId)).pipe(
      passing("1 second"),
      waitUntil("it to wait", (all) => all.length > 0),
    );
    yield* chat.kill;
    yield* quay.away(false);
    yield* chat.start();
    const texts = yield* said(chat, quay, place, 2);
    expect(texts.at(-1)).toBe("<@u-anna> and @Mira, paint it");
    expect((yield* quay.notified).at(-1)).toBe(ANNA);
  }),
);

const mention = (id: string) => `<mention id="${id}"/>`;
const answerIn = (name: string, text: string) => `<reply to="${name}">${text}</reply>`;

it.effect("mentions whoever has written there, also in a turn of somebody else, and names all others", () =>
  Effect.gen(function* () {
    const { quay, chat, pier, dock, threadId } = yield* together();
    yield* quay.says(pier.place, "I have the paint", { by: ANNA });
    yield* chat.heardBy("the paint");
    yield* chat.answers(threadId, answerIn(pier.name, "Bring it"));
    yield* quay.says(dock.place, "And the dock?", { by: ROBIN });
    yield* chat.heardBy("the dock");
    yield* chat.answers(threadId, answerIn(dock.name, "Later"));
    yield* said(chat, quay, dock.place, 2);

    yield* quay.says(pier.place, "Who paints it?", { by: ANNA });
    yield* chat.heardBy("Who paints");
    const all = [mention(ANNA), mention("owner"), mention(ROBIN), mention("channel"), `\`${mention(ANNA)}\``];
    yield* chat.answers(threadId, answerIn(pier.name, all.join(" ")));
    yield* called(quay, pier.place, `<@${ANNA}> <@${ME}> Robin channel \`${mention(ANNA)}\``);
    expect(yield* quay.notified).toEqual([ANNA, ME]);
  }),
);

it.effect("sends an answer anew where a mention comes after its first words, as an edit tells nobody", () =>
  Effect.gen(function* () {
    const { quay, chat } = yield* linked();
    const { place, threadId, name } = yield* begin(chat, quay, "Pier", "Is it painted?", ANNA);
    yield* chat.writes(threadId, `<reply to="${name}">It is.`);
    const [first] = yield* saidIn(quay, place).pipe(
      passing("1 second"),
      waitUntil("its first words", (all) => all.length > 0),
    );
    yield* chat.writes(threadId, `<reply to="${name}">It is.\n\n<mention id="${ANNA}`);
    yield* chat.writes(threadId, `<reply to="${name}">It is.\n\n${mention(ANNA)}, loo`);
    yield* chat.answers(threadId, answerIn(name, `It is.\n\n${mention(ANNA)}, look`));
    expect(yield* called(quay, place, `It is.\n\n<@${ANNA}>, look`)).toHaveLength(1);
    const [last] = yield* saidIn(quay, place);
    expect(last?.id).not.toBe(first?.id);
    expect(yield* quay.isEdited(last?.id ?? "")).toBe(false);
    expect(yield* quay.notified).toEqual([ANNA]);
  }),
);

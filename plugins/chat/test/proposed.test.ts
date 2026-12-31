import { mentionHref } from "@loft/domain/Mention";
import { expect, it } from "@effect/vitest";
import * as ChatThread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";

import type { About, Says } from "../src/rules.ts";
import { ANNA, makeQuay, QUAY } from "../src/testing/quay.ts";
import { ELSEWHERE, reply } from "./chatHost.ts";
import type { ChatHost } from "./chatHost.ts";
import { begin, linked, said } from "./chatSteps.ts";

// Rules that an agent proposes because the person wants them. That only the person allows them is in `AccessLive.test.ts`.

const channelOf = ({ platform, id }: ChatThread.ChatThread): About => ({
  _tag: "Place",
  place: ChatThread.toString(ChatThread.make(platform, id.split("/")[0] ?? "")),
});
const saysOf = (chat: ChatHost, about: About) =>
  Effect.map(Effect.orDie(chat.store.rules.of(QUAY)), (all) => all.find((one) => about._tag === one.about._tag)?.says);
const rule = (chat: ChatHost, about: About, says: Says) => Effect.orDie(chat.store.rules.set(QUAY, { about, says }));

it.effect("has the person see what holds and what will, and changes that and nothing else of the rule", () =>
  Effect.gen(function* () {
    const { quay, chat } = yield* linked();
    const { place, threadId, name } = yield* begin(chat, quay, "Pier", "Answer here only when you are named");
    const pier = channelOf(place);
    yield* rule(chat, pier, { hears: "everything", may: "read" });
    const { asked, said: told } = yield* chat.proposes(threadId, { where: name, hears: "mentions" });
    const after = yield* saysOf(chat, pier);
    const again = yield* chat.proposes(threadId, { where: name, hears: "mentions" });
    const every = yield* chat.proposes(threadId, { where: name, hears: 90 });
    yield* chat.proposes(threadId, { where: name, hears: "usual" });
    expect(asked).toEqual([
      {
        target: "#Pier in Quay (harbour)",
        detail: "",
        about: "Reads: Everything, right away → Mentions",
        isForPerson: true,
      },
    ]);
    expect(told).toContain("Changed for #Pier");
    expect(after).toEqual({ hears: "mentions", may: "read" });
    expect(again).toEqual({ asked: [], said: "It is so already in #Pier." });
    expect(every.asked[0]?.about).toBe("Reads: Mentions → Everything, in batches, every 90 minutes");
    expect(yield* saysOf(chat, pier)).toEqual({ may: "read" });
  }),
);

it.effect("says what holds for all who write in a group with a chosen thread, and who has a rule of their own", () =>
  Effect.gen(function* () {
    const { quay, chat } = yield* linked({ hasGroups: true });
    const group = yield* quay.channelNamed("Family");
    const family: About = { _tag: "Place", place: ChatThread.toString(group) };
    yield* rule(chat, family, { listensTo: "everybody" });
    yield* quay.says(group, "Remember the milk", { by: ANNA, mentionsSelf: true });
    yield* chat.answers(yield* chat.heardBy("Remember the milk"), reply("family", "I will"));
    yield* said(chat, quay, group, 1);
    yield* quay.says(group, "All of it comes to you", { mentionsSelf: true });
    const threadId = yield* chat.heardBy("All of it comes to you");
    yield* rule(chat, { _tag: "Person", userId: ANNA }, { goesTo: "newThread", hears: "nothing" });
    yield* rule(chat, { _tag: "Kind", kind: "member" }, { goesTo: "placeThread" });
    const propose = (input: object) => chat.proposes(threadId, { where: "family", ...input });
    const chosen = yield* propose({ goesTo: "thisThread" });
    const again = yield* propose({ goesTo: "thisThread" });
    const heard = yield* propose({ hears: "everything" });
    const heardAgain = yield* propose({ hears: "everything" });
    const split = yield* propose({ goesTo: "newThread" });
    const title = "Remember the milk";
    // No rule of anybody counts in a group that is one conversation.
    expect(chosen.asked[0]?.about).toBe(`Sends to: One thread for this chat → Thread “${title}”`);
    expect(again.said).toBe("It is so already in #Family.");
    expect(heard.asked[0]?.about).toBe("Reads: Mentions → Everything, right away (Anna: Nothing)");
    expect(heardAgain.said).toBe(
      "It is so already in #Family, but not for those with a rule of their own. Reads (Anna: Nothing).",
    );
    expect(split.asked[0]?.about).toBe(
      `Sends to: Thread “${title}” → New thread per mention (Members: One thread for this chat)`,
    );
  }),
);

it.effect("proposes nothing at the word of somebody else", () =>
  Effect.gen(function* () {
    const { quay, chat } = yield* linked();
    const { threadId, name } = yield* begin(chat, quay, "Pier", "Hear all that we say here", ANNA);
    const { asked, said: told } = yield* chat.proposes(threadId, { where: name, hears: "everything" });
    expect(asked).toEqual([]);
    expect(told).toContain("Somebody else has a hand in this");
    expect(yield* Effect.orDie(chat.store.rules.of(QUAY))).toEqual([]);
  }),
);

it.effect("writes into a channel that it was given so, at once", () =>
  Effect.gen(function* () {
    const { quay, chat } = yield* linked();
    const team = yield* quay.channelNamed("Team");
    const { threadId, name } = yield* begin(chat, quay, "Pier", "Say hello to the team");
    const { asked, said: told } = yield* chat.proposes(threadId, { where: "#team", writesFirst: "thisThread" });
    yield* chat.answers(threadId, `${reply("team", "Hello")} ${reply(name, "Done")}`);
    yield* said(chat, quay, team, 1);
    expect(asked[0]?.about).toBe("Can write first: Nobody → Thread “Say hello to the team”");
    expect(told).toContain("You may write first in `team`");
  }),
);

it.effect("knows the person's own chat, and what cannot be said of it", () =>
  Effect.gen(function* () {
    const { quay, chat, direct } = yield* linked();
    yield* quay.says(direct, "Write to me here each morning");
    const threadId = yield* chat.heardBy("each morning");
    const wrong = yield* chat.proposes(threadId, { where: "direct", hears: "nothing" });
    const nothing = yield* chat.proposes(threadId, { where: "you" });
    const { asked } = yield* chat.proposes(threadId, { where: "you", writesFirst: "thisThread" });
    expect(wrong.said).toBe("`hears` is nothing that can be said of your own chat.");
    expect(nothing.said).toContain("Say what is to change");
    expect(asked[0]).toMatchObject({ target: "your own chat in Quay (harbour)" });
    expect(yield* saysOf(chat, { _tag: "Kind", kind: "owner" })).toMatchObject({ writesFirst: { threadId } });
  }),
);

const linkTo = (id: string) => mentionHref({ kind: "thread", id });
it.effect("proposes another thread by its link, which the card names", () =>
  Effect.gen(function* () {
    const { quay, chat } = yield* linked();
    const { place, threadId } = yield* begin(chat, quay, "Pier", "Have this go to the thread about boats");
    const [own, secret] = [yield* chat.project("Boats"), yield* chat.project("Vault", { zoneId: ELSEWHERE })];
    const [boats, vault] = [yield* chat.threadIn(own, "All about boats"), yield* chat.threadIn(secret, "Codes")];
    const propose = (goesTo: string) => chat.proposes(threadId, { where: "pier", goesTo });
    const wrong = yield* Effect.forEach(
      [linkTo(vault), linkTo("nobody"), mentionHref({ kind: "project", id: own }), "the one about boats"],
      propose,
    );
    const { asked, said: told } = yield* propose(linkTo(boats));
    for (const one of wrong) {
      expect(one).toEqual({ asked: [], said: expect.stringContaining("is no thread that this chat can go to") });
    }
    expect(asked).toMatchObject([
      { about: "Sends to: New thread per mention → Thread “All about boats”", isForPerson: true },
    ]);
    expect(told).toContain("Changed for #Pier");
    expect(yield* saysOf(chat, channelOf(place))).toEqual({ goesTo: { _tag: "Thread", threadId: boats } });
  }),
);

it.effect("proposes where reports go, by a project of its zone", () =>
  Effect.gen(function* () {
    const { quay, chat } = yield* linked();
    const [product, secret] = [yield* chat.project("Product"), yield* chat.project("Vault", { zoneId: ELSEWHERE })];
    const { threadId } = yield* begin(chat, quay, "Pier", "Hand the reports on");
    const propose = (reportsTo: string) => chat.proposes(threadId, { where: "pier", reportsTo });
    const wrong = yield* propose(mentionHref({ kind: "project", id: secret }));
    const { asked } = yield* propose(mentionHref({ kind: "project", id: product }));
    const back = yield* propose("nowhere");
    expect(wrong.said).toContain("is no project that this chat can hand anything to");
    expect(asked[0]).toMatchObject({ about: "Hands reports to: Nowhere → Product", isForPerson: true });
    expect(back.asked[0]?.about).toBe("Hands reports to: Product → Nowhere");
  }),
);

it.effect("finds no channel of another zone, and none that nobody knows", () =>
  Effect.gen(function* () {
    const yard = yield* makeQuay({ platform: "yard" });
    const { quay, chat } = yield* linked(undefined, { quay: yard, zoneId: ELSEWHERE });
    yield* yard.channelNamed("Secret");
    const { threadId } = yield* begin(chat, quay, "Pier", "Hear all of it");
    const told = yield* Effect.forEach(["secret", "nowhere"], (where) =>
      Effect.map(chat.proposes(threadId, { where, hears: "everything" }), (one) => one.said),
    );
    expect(told).toEqual([
      'There is no channel "secret" that the bot is in, or that anybody has written in.',
      'There is no channel "nowhere" that the bot is in, or that anybody has written in.',
    ]);
  }),
);

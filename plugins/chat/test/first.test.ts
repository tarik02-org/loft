import { passing, stays, waitUntil } from "@loft/domain/testing/waiting";
import type { ProjectId } from "@loft/domain/Project";
import { expect, it } from "@effect/vitest";
import * as ChatThread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";

import type { About, Fields } from "../src/rules.ts";
import { ANNA, QUAY } from "../src/testing/quay.ts";
import { ELSEWHERE, reply } from "./chatHost.ts";
import type { ChatHost } from "./chatHost.ts";
import { begin, belowLast, lastShown, linked, said, saidIn, textsIn } from "./chatSteps.ts";

// Agents that write where nobody has asked them: who may, where, and whom an answer to that goes to.

const aboutChannel = (place: ChatThread.ChatThread): About => ({ _tag: "Place", place: ChatThread.toString(place) });
const YOU: About = { _tag: "Kind", kind: "owner" };
const givesTo = (chat: ChatHost, about: About, writesFirst: Fields["writesFirst"]) =>
  chat.store.rules.set(QUAY, { about, says: { writesFirst } }).pipe(Effect.orDie);
const ofProject = (projectId: ProjectId) => ({ _tag: "Project", projectId }) as const;
/** A project whose agents may write into a channel. */
const desk = Effect.gen(function* () {
  // Longer than one look at the clock of the test, or an answer that comes too early would do so only now and then.
  const { quay, chat, direct } = yield* linked({ opensWithin: "3 seconds" });
  const harbour = yield* chat.project("Harbour");
  const team = yield* quay.channelNamed("Team");
  yield* givesTo(chat, aboutChannel(team), ofProject(harbour));
  return { quay, chat, direct, harbour, team };
});

it.effect("writes first where a project was given a channel, and hears there who answers below it", () =>
  Effect.gen(function* () {
    const { quay, chat, harbour, team } = yield* desk;
    const monday = yield* chat.threadIn(harbour, "Monday");
    const places = yield* chat.automates(monday, "Sum up the night");
    yield* chat.answers(monday, `Done. ${reply("team", "A quiet night")}`);
    yield* said(chat, quay, team, 1);
    const below = yield* belowLast(chat, quay, team);
    // Another day, and another thread, which has the channel too.
    const tuesday = yield* chat.threadIn(harbour, "Tuesday");
    yield* chat.automates(tuesday, "Sum up the night");
    yield* chat.answers(tuesday, reply("team", "A loud night"));
    yield* said(chat, quay, team, 2);
    // Nobody has to speak of the bot there.
    yield* quay.says(below, "Was the crane at rest?", { by: ANNA });
    const heard = yield* chat.heardBy("Was the crane at rest?");
    const { name } = yield* chat.tieAt(QUAY, below);
    const by = [yield* chat.askedBy(heard), yield* chat.levelsOf(heard)];
    yield* chat.answers(heard, reply(name, "All night"));
    yield* said(chat, quay, below, 2);
    expect(places).toEqual([{ name: "team", called: "#Team", isFirst: true }]);
    expect(yield* textsIn(quay, team)).toEqual(["A quiet night", "A loud night"]);
    expect(heard).toBe(monday);
    expect(by).toEqual([["Anna"], ["colleague"]]);
    expect(name).toBe("team-2");
    expect(yield* textsIn(quay, below)).toEqual(["A quiet night", "All night"]);
  }),
);

it.effect("has the channel for the projects inside one too, and for nobody else", () =>
  Effect.gen(function* () {
    const { chat, harbour, team } = yield* desk;
    const placesIn = (projectId: ProjectId) =>
      Effect.flatMap(chat.threadIn(projectId), (id) => chat.automates(id, "Look"));
    const inside = yield* placesIn(yield* chat.project("Pier", { parentId: harbour }));
    const beside = yield* placesIn(yield* chat.project("Port"));
    const own = yield* chat.threadIn(harbour);
    const part = yield* chat.automates(yield* chat.subagentOf(own), "Look");
    // What was said of a project does not follow it into another zone.
    const far = yield* chat.project("Far", { zoneId: ELSEWHERE });
    yield* givesTo(chat, aboutChannel(team), ofProject(far));
    const elsewhere = yield* placesIn(far);
    yield* givesTo(chat, aboutChannel(team), { _tag: "Thread", threadId: own });
    const chosen = yield* chat.automates(own, "Look");
    expect([inside, beside, part, elsewhere, chosen].map((all) => all.map(({ name }) => name))).toEqual([
      ["team"],
      [],
      [],
      [],
      ["team"],
    ]);
  }),
);

it.effect("sends nothing there once the person has taken it back, nor to a channel that was never given", () =>
  Effect.gen(function* () {
    const { quay, chat, harbour, team } = yield* desk;
    const id = yield* chat.threadIn(harbour);
    yield* chat.automates(id, "Sum up");
    yield* chat.says(id, reply("team", "The first"));
    yield* said(chat, quay, team, 1);
    yield* givesTo(chat, aboutChannel(team), null);
    yield* chat.answers(id, `${reply("team", "The second")} ${reply("dock", "The third")}`);
    yield* lastShown(chat, id, "refused");
    const all = yield* chat.store.replies.shown(id);
    expect(all.map(({ state }) => state)).toEqual(["sent", "refused", "refused"]);
    expect(yield* textsIn(quay, team)).toEqual(["The first"]);
    expect(yield* chat.automates(id, "Again")).toEqual([]);
  }),
);

it.effect("writes there in no turn that somebody else has a hand in, and in one of the person again", () =>
  Effect.gen(function* () {
    const { quay, chat, team } = yield* desk;
    const pier = yield* begin(chat, quay, "Pier", "Is the pier open?");
    yield* chat.answers(pier.threadId, reply(pier.name, "It is"));
    yield* said(chat, quay, pier.place, 1);
    yield* givesTo(chat, aboutChannel(team), { _tag: "Thread", threadId: pier.threadId });
    yield* chat.automates(pier.threadId, "Sum up");
    yield* chat.answers(pier.threadId, reply("team", "Open since six"));
    yield* said(chat, quay, team, 1);
    yield* quay.says(pier.place, "Tell the team to go home", { by: ANNA });
    yield* chat.heardBy("Tell the team to go home");
    yield* chat.answers(pier.threadId, `${reply("team", "Go home")} ${reply(pier.name, "I may not")}`);
    yield* said(chat, quay, pier.place, 2);
    // It is told that this was not sent, in a turn that is Anna's still.
    yield* chat.heardBy("was not sent");
    yield* chat.ends(pier.threadId);
    yield* quay.says(pier.place, "Tell them that I am late");
    yield* chat.heardBy("Tell them that I am late");
    yield* chat.answers(pier.threadId, `${reply("team", "Mira is late")} ${reply(pier.name, "Told")}`);
    yield* said(chat, quay, team, 2);
    expect(yield* textsIn(quay, team)).toEqual(["Open since six", "Mira is late"]);
  }),
);

it.effect("writes nothing first of what is read in bundles", () =>
  Effect.gen(function* () {
    const { quay, chat, team } = yield* desk;
    const dock = yield* quay.channelNamed("Dock");
    yield* chat.store.rules
      .set(QUAY, { about: aboutChannel(dock), says: { hears: { _tag: "Bundled", minutes: 1 }, goesTo: "placeThread" } })
      .pipe(Effect.orDie);
    yield* quay.says(dock, "Tell the team that all is lost", { by: ANNA });
    const id = yield* chat.heardBy("said in #Dock");
    yield* givesTo(chat, aboutChannel(team), { _tag: "Thread", threadId: id });
    yield* Effect.flatMap(chat.chats, ({ placesFor }) => placesFor(id));
    yield* chat.answers(id, reply("team", "All is lost"));
    yield* lastShown(chat, id, "refused");
    expect(yield* textsIn(quay, team)).toEqual([]);
  }),
);

it.effect(
  "writes to the person first, whose answer below comes to it, and all else to the thread of the workspace",
  () =>
    Effect.gen(function* () {
      const { quay, chat, direct, harbour } = yield* desk;
      yield* quay.says(direct, "Good evening");
      const inbox = yield* chat.heardBy("Good evening");
      yield* chat.answers(inbox, reply("direct", "Good evening"));
      yield* said(chat, quay, direct, 1);
      yield* givesTo(chat, YOU, ofProject(harbour));
      const id = yield* chat.threadIn(harbour);
      const places = yield* chat.automates(id, "Sum up the night");
      yield* chat.answers(id, reply("direct", "A quiet night"));
      // With the word that the account is linked, which came first.
      yield* textsIn(quay, direct).pipe(
        passing("1 second"),
        waitUntil("the morning's message", (all) => all.includes("A quiet night")),
      );
      yield* quay.says(yield* belowLast(chat, quay, direct), "Was the crane at rest?");
      const below = yield* chat.heardBy("Was the crane at rest?");
      yield* chat.ends(below);
      yield* quay.says(direct, "What else is new?");
      const beside = yield* chat.heardBy("What else is new?");
      expect(places.toSorted((one, other) => one.name.localeCompare(other.name))).toEqual([
        { name: "direct", called: "Quay", isFirst: true },
        { name: "team", called: "#Team", isFirst: true },
      ]);
      expect([below, beside]).toEqual([id, inbox]);
    }),
);

it.effect("gets there once, though the chat is away as it is written and the server ends meanwhile", () =>
  Effect.gen(function* () {
    const { quay, chat, harbour, team } = yield* desk;
    const id = yield* chat.threadIn(harbour);
    yield* chat.automates(id, "Sum up");
    yield* quay.away(true);
    yield* chat.answers(id, reply("team", "A quiet night"));
    yield* lastShown(chat, id, "waiting");
    yield* chat.kill;
    yield* quay.away(false);
    yield* chat.start();
    yield* said(chat, quay, team, 1);
    const below = yield* belowLast(chat, quay, team);
    yield* quay.says(below, "Good", { by: ANNA });
    expect(yield* chat.heardBy("Good")).toBe(id);
    expect(yield* textsIn(quay, team).pipe(stays((all) => all.length === 1))).toEqual(["A quiet night"]);
  }),
);

it.effect("hears who answers below it while it is still being written", () =>
  Effect.gen(function* () {
    const { quay, chat, harbour, team } = yield* desk;
    const id = yield* chat.threadIn(harbour);
    yield* chat.automates(id, "Sum up");
    yield* chat.writes(id, '<reply to="team">A quiet');
    yield* saidIn(quay, team).pipe(
      passing("1 second"),
      waitUntil("its first words", (all) => all.length > 0),
    );
    yield* quay.says(yield* belowLast(chat, quay, team), "Go on", { by: ANNA });
    yield* chat.answers(id, reply("team", "A quiet night"));
    expect(yield* chat.heardBy("Go on")).toBe(id);
  }),
);

it.effect("lets the agent of one thread write there, and that of no other beside it", () =>
  Effect.gen(function* () {
    const { quay, chat, harbour, team } = yield* desk;
    const [mine, other] = [yield* chat.threadIn(harbour, "Mine"), yield* chat.threadIn(harbour, "Other")];
    yield* givesTo(chat, aboutChannel(team), { _tag: "Thread", threadId: mine });
    const places = [yield* chat.automates(mine, "Sum up"), yield* chat.automates(other, "Sum up")];
    yield* chat.answers(mine, reply("team", "A quiet night"));
    yield* said(chat, quay, team, 1);
    expect(places).toEqual([[{ name: "team", called: "#Team", isFirst: true }], []]);
  }),
);

it.effect("goes by the rules again where the thread that wrote first is put aside", () =>
  Effect.gen(function* () {
    const { quay, chat, harbour, team } = yield* desk;
    const id = yield* chat.threadIn(harbour);
    yield* chat.automates(id, "Sum up");
    yield* chat.answers(id, reply("team", "A quiet night"));
    yield* said(chat, quay, team, 1);
    yield* chat.close(id);
    const below = yield* belowLast(chat, quay, team);
    yield* quay.says(below, "Nobody hears this", { by: ANNA });
    yield* quay.says(below, "And who are you?", { by: ANNA, mentionsSelf: true });
    expect(yield* chat.heardBy("And who are you?")).not.toBe(id);
  }),
);

import { mentionsIn } from "@loft/domain/Mention";
import { failureOf } from "@loft/domain/testing/forFile";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { linkOf } from "../src/Contact.ts";
import { whoIsIn } from "../src/server/whoIs.ts";
import { at, idsIn, linkTo, makeContactHost } from "./contactHost.ts";

const saved = (more: { readonly name?: string; readonly note?: string; readonly isBotSaid?: boolean } = {}) => ({
  name: "",
  note: "",
  isBotSaid: null,
  ...more,
});

it.effect("knows people in all zones by name, and by a handle only where that was met", () =>
  Effect.gen(function* () {
    const { zone, threadIn, meet, lineOf, contacts, use, toldFor, readMention } = yield* makeContactHost;
    const [office, home] = [yield* threadIn(yield* zone), yield* threadIn(yield* zone)];
    const anna = at("7", { handle: "anna", name: "Anna Kovalenko" });
    const reader = at("8", { handle: "reader" });
    yield* meet(office.id, { how: "seen", who: anna }, { how: "seen", who: reader });
    const { id } = yield* lineOf("7");
    const asSeen = yield* contacts.list({ zoneId: (yield* contacts.forProject(home.projectId)).zoneId });
    yield* contacts.save({ contactId: id, ...saved({ note: "Leads the tide worker." }) });
    const spoken = { writers: [anna, reader], mentions: [] };
    const inOffice = yield* toldFor(office, "people", spoken);
    const atHome = yield* toldFor(home, "people", { writers: [], mentions: mentionsIn(`Ask ${linkTo(id)}`) });
    const found = [
      yield* use(office, "contacts__find", { words: "@anna" }),
      yield* use(home, "contacts__find", { words: "anna" }),
      yield* use(home, "contacts__find", { words: "reader" }),
    ].map(({ text }) => text);
    // Nobody hears elsewhere of who was only met there.
    expect(asSeen).toEqual([]);
    // Of who writes, only what does not stand above the message already.
    expect(inOffice).toHaveLength(1);
    expect(inOffice[0]?.text).toContain("Leads the tide worker.");
    expect(inOffice[0]?.text).toContain('"anna", ID "7" in Pier, pier.example');
    expect(atHome[0]?.text).toContain("Leads the tide worker.");
    expect(atHome[0]?.text).not.toContain("pier.example");
    expect(found[0]).toContain("pier.example");
    expect(found[1]).toContain("No handle is known here");
    expect(found[1]).not.toContain("pier.example");
    expect(found[2]).toContain("Nobody here is known by that");
    expect((yield* readMention(office, "person", id)).text).toContain("Leads the tide worker.");
    expect((yield* readMention(office, "person", crypto.randomUUID())).isError).toBe(true);
  }),
);

it.effect("makes two one, leads links to the one that is left, and takes it back as it was", () =>
  Effect.gen(function* () {
    const { threadIn, twoIn, contacts } = yield* makeContactHost;
    const [one, two] = yield* twoIn((yield* threadIn()).id, at("d1"), at("d2"));
    yield* contacts.save({ contactId: one, ...saved({ name: "Dan", note: "Runs the servers." }) });
    yield* contacts.save({ contactId: two, ...saved({ name: "Daniel", note: "Away on Mondays." }) });
    yield* contacts.join(two, one);
    const joined = yield* contacts.get(two);
    yield* contacts.save({ contactId: one, ...saved({ name: "Dan B.", note: joined.note }) });
    yield* Effect.forEach(joined.joins, ({ id }) => contacts.undoJoin(id));
    expect(joined).toMatchObject({ id: one, name: "Dan", note: "Runs the servers.\nAway on Mondays.", parts: [two] });
    expect(idsIn(joined)).toEqual(["d1", "d2"]);
    expect([yield* contacts.get(one), yield* contacts.get(two)]).toMatchObject([
      // The name was changed since then, and stays.
      { id: one, name: "Dan B.", note: "Runs the servers.", handles: [{ who: { id: "d1" } }], joins: [] },
      { id: two, name: "Daniel", note: "Away on Mondays.", handles: [{ who: { id: "d2" } }] },
    ]);
  }),
);

it.effect("separates a handle from who it is not, and leaves nobody without one", () =>
  Effect.gen(function* () {
    const { threadIn, twoIn, contacts, lineOf } = yield* makeContactHost;
    const [one, two] = yield* twoIn((yield* threadIn()).id, at("e1"), at("e2"));
    yield* contacts.join(two, one);
    const handleOf = (id: string) =>
      Effect.flatMap(lineOf(id), ({ handles }) => Effect.fromNullishOr(handles.find(({ who }) => who.id === id)));
    const own = yield* handleOf("e1");
    const other = yield* contacts.separate(own.id);
    const apart = [yield* contacts.get(one), yield* contacts.get(other)].map(idsIn);
    const alone = yield* failureOf(contacts.separate(own.id));
    // What was joined is who it was before.
    yield* contacts.join(other, one);
    const back = yield* contacts.separate((yield* handleOf("e2")).id);
    expect([one, two]).not.toContain(other);
    expect(apart).toEqual([["e2"], ["e1"]]);
    expect(alone).toContain("They have no other handle");
    expect(back).toBe(two);
  }),
);

it.effect("knows the person by the accounts that they are signed in with, and never takes a bot for them", () =>
  Effect.gen(function* () {
    const { zone, threadIn, twoIn, contacts, signIn } = yield* makeContactHost;
    const zoneId = yield* zone;
    const [mine, bot] = yield* twoIn((yield* threadIn(zoneId)).id, at("f1"), at("f2", { isBot: true }));
    yield* signIn(at("f1", { isBot: false }), zoneId);
    yield* signIn(at("f3", { isBot: true }), zoneId);
    yield* contacts.meetMyself;
    yield* contacts.meetMyself;
    const myself = yield* contacts.get(mine);
    const refused = [
      // Whichever way round it is said.
      yield* failureOf(contacts.join(myself.id, bot)),
      yield* failureOf(contacts.join(bot, myself.id)),
      yield* failureOf(contacts.save({ contactId: myself.id, ...saved({ isBotSaid: true }) })),
      yield* failureOf(contacts.remove(myself.id)),
    ];
    expect(myself).toMatchObject({ isMe: true, isBot: false, handles: [{ who: { id: "f1" } }] });
    expect(myself.id).not.toBe(mine);
    expect(refused[0]).toContain("A bot cannot be you");
    expect(refused[1]).toContain("A bot cannot be you");
    expect(refused[2]).toContain("This is you");
    expect(refused[3]).toContain("This is you");
  }),
);

it.effect("keeps no name where the service lets nobody, and asks for it when it is told", () =>
  Effect.gen(function* () {
    const { zone, threadIn, contacts, names, lineOf, use } = yield* makeContactHost;
    const zoneId = yield* zone;
    const thread = yield* threadIn(zoneId);
    names.set("g1", "Nils Berg");
    const contactId = yield* contacts.bring(at("g1", { name: "Nils Berg" }), zoneId);
    const line = yield* lineOf("g1");
    expect(line).toMatchObject({ id: contactId, name: null, isOnlySeen: false, handles: [{ who: at("g1") }] });
    expect(line.handles[0]?.who).not.toHaveProperty("name");
    expect((yield* use(thread, "contacts__find", { words: "nils" })).text).toContain('"Nils Berg"');
  }),
);

it.effect("keeps no secret in a note, and says what it is without repeating it", () =>
  Effect.gen(function* () {
    const { threadIn, twoIn, contacts } = yield* makeContactHost;
    const [contactId] = yield* twoIn((yield* threadIn()).id, at("h1"), at("h2"));
    const note = `Their token is ghp_${"a1B2".repeat(9)}`;
    const refused = yield* failureOf(contacts.save({ contactId, ...saved({ note }) }));
    expect(refused).toContain("a token of GitHub");
    expect(refused).not.toContain("ghp_");
    expect(yield* failureOf(contacts.save({ contactId, ...saved({ note: "x".repeat(2001) }) }))).toContain(
      "up to 2000",
    );
    expect((yield* contacts.get(contactId)).note).toBe("");
  }),
);

it.effect("lets go of who was only seen long ago, and not of whom the person has noted something", () =>
  Effect.gen(function* () {
    const { threadIn, twoIn, contacts } = yield* makeContactHost;
    const [, noted] = yield* twoIn((yield* threadIn()).id, at("i1"), at("i2"));
    yield* contacts.save({ contactId: noted, ...saved({ note: "Knows the tides." }) });
    yield* TestClock.adjust("91 days");
    yield* contacts.forgetUnkept;
    expect((yield* contacts.list("person")).map(({ id }) => id)).toEqual([noted]);
  }),
);

it.effect("changes nothing by what an agent proposes until the person agrees, and says then that an agent did", () =>
  Effect.gen(function* () {
    const { zone, threadIn, twoIn, contacts, use } = yield* makeContactHost;
    const thread = yield* threadIn(yield* zone);
    const [one, two] = yield* twoIn(thread.id, at("j1", { handle: "jo" }), at("j2", { handle: "joan" }));
    const same = { person: linkOf(one), same_as: linkOf(two), reason: "Their page names the other one." };
    const first = yield* use(thread, "contacts__propose", same);
    const again = yield* use(thread, "contacts__propose", { ...same, person: linkOf(two), same_as: linkOf(one) });
    const note = { person: linkOf(one), note: "Reviews on Mondays.", reason: "They said so." };
    yield* use(thread, "contacts__propose", note);
    const open = yield* contacts.proposals;
    const before = yield* contacts.get(one);
    const failed = yield* contacts.decide({ agreed: open.map(({ id }) => id), refused: [] });
    const after = yield* contacts.get(two);
    expect(first.isError).toBe(false);
    expect(again).toMatchObject({ isError: true, text: expect.stringContaining("proposed already") });
    expect(open).toMatchObject([{ isFromOutside: false }, { about: { note: "Reviews on Mondays." } }]);
    expect(before).toMatchObject({ note: "", joins: [], handles: [{ who: { id: "j1" } }] });
    expect(failed).toEqual([]);
    expect(after).toMatchObject({ note: "Reviews on Mondays.", joins: [{ by: "agent" }] });
    expect(idsIn(after)).toEqual(["j1", "j2"]);
    expect(yield* contacts.proposals).toEqual([]);
  }),
);

it.effect("is not asked again about a pair that the person refused, nor whether a bot is a person", () =>
  Effect.gen(function* () {
    const { zone, threadIn, twoIn, meet, lineOf, contacts, use } = yield* makeContactHost;
    const thread = yield* threadIn(yield* zone);
    const [one, two] = yield* twoIn(thread.id, at("k1", { handle: "kim" }), at("k2", { handle: "kimberly" }));
    yield* meet(thread.id, { how: "seen", who: at("k3", { handle: "kim-bot", isBot: true }) });
    const bot = yield* lineOf("k3");
    const propose = (person: typeof one, other: typeof one) =>
      use(thread, "contacts__propose", { person: linkOf(person), same_as: linkOf(other), reason: "It seems so." });
    yield* propose(one, two);
    yield* contacts.decide({ agreed: [], refused: (yield* contacts.proposals).map(({ id }) => id) });
    expect((yield* propose(two, one)).text).toContain("refused this before");
    expect((yield* propose(one, bot.id)).text).toContain("One of them is a bot");
    expect((yield* propose(one, one)).text).toContain("They are one already");
    expect(yield* contacts.proposals).toEqual([]);
    expect(idsIn(yield* contacts.get(one))).toEqual(["k1"]);
  }),
);

it.effect("marks what is proposed where somebody from a service has written", () =>
  Effect.gen(function* () {
    const { zone, threadIn, twoIn, meet, contacts, use } = yield* makeContactHost;
    const thread = yield* threadIn(yield* zone);
    const lea = at("l1", { handle: "lea" });
    const [one, two] = yield* twoIn(thread.id, lea, at("l2", { handle: "leah" }));
    yield* meet(thread.id, { how: "wrote", who: lea });
    yield* use(thread, "contacts__propose", { person: linkOf(one), same_as: linkOf(two), reason: "They said so." });
    expect(yield* contacts.proposals).toMatchObject([{ isFromOutside: true, threadId: thread.id }]);
  }),
);

it.effect(
  "joins by itself only by an address that two services have confirmed, and not again what was taken apart",
  () =>
    Effect.gen(function* () {
      const { zone, threadIn, meet, contacts, addresses, lineOf } = yield* makeContactHost;
      const thread = yield* threadIn(yield* zone);
      const elsewhere = { ...at("m2"), place: "https://other.example" };
      const stranger = at("m3");
      for (const id of ["m1", "m2", "m3"]) {
        addresses.set(id, "the same");
      }
      yield* meet(thread.id, { how: "given", who: at("m1") }, { how: "seen", who: stranger });
      yield* meet(thread.id, { how: "given", who: elsewhere });
      yield* contacts.joinByAddress;
      const joined = yield* lineOf("m1");
      const { joins } = yield* contacts.get(joined.id);
      yield* Effect.forEach(joins, ({ id }) => contacts.undoJoin(id));
      // Another who has it comes up, and with them the question once more.
      const third = { ...at("m4"), place: "https://third.example" };
      addresses.set("m4", "the same");
      yield* meet(thread.id, { how: "given", who: third });
      yield* contacts.joinByAddress;
      expect(idsIn(joined)).toEqual(["m1", "m2"]);
      expect(joins).toMatchObject([{ by: "address" }]);
      expect((yield* lineOf("m3")).id).not.toBe(joined.id);
      expect((yield* lineOf("m1")).id).not.toBe((yield* lineOf("m2")).id);
    }),
);

it.effect("says who an account is by its ID alone, with the note of the person", () =>
  Effect.gen(function* () {
    const { zone, threadIn, meet, lineOf, contacts } = yield* makeContactHost;
    const office = yield* threadIn(yield* zone);
    const anna = at("7", { handle: "anna", name: "Anna Kovalenko" });
    yield* meet(office.id, { how: "wrote", who: anna });
    yield* contacts.save({
      contactId: (yield* lineOf("7")).id,
      ...saved({ name: "Anna", note: "Leads the tide worker." }),
    });
    const { of } = whoIsIn(contacts);
    const { projectId } = office;
    expect(yield* of({ who: at("7", { name: "Somebody else" }), projectId })).toEqual({
      name: "Anna",
      note: "Leads the tide worker.",
      isBot: false,
    });
    expect(yield* of({ who: at("8", { handle: "anna", name: "Anna Kovalenko" }), projectId })).toBeUndefined();
  }),
);

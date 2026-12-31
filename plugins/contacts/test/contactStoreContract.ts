import type { ThreadId } from "@loft/domain/Thread";
import type { Known } from "@loft/domain/Who";
import type { ZoneId } from "@loft/domain/Zone";
import { expect, layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import type { ContactId, How } from "../src/Contact.ts";
import type { Appearance } from "../src/server/appearances.ts";
import { ContactStore } from "../src/server/ContactStore.ts";

/** Threads in which people come up. */
export class ContactGround extends Context.Service<
  ContactGround,
  {
    readonly zone: Effect.Effect<ZoneId>;
    readonly thread: (zoneId: ZoneId) => Effect.Effect<ThreadId>;
    /** Has the projection write down who came up there. */
    readonly meet: (threadId: ThreadId, all: ReadonlyArray<Appearance>, at: number) => Effect.Effect<void>;
    /** Has time go by for what is stored. */
    readonly pass: (days: number) => Effect.Effect<void>;
  }
>()("@loft/plugin-contacts/test/ContactGround") {}

let made = 0;
/** Somebody whom no other test has. */
export const somebody = (more: Partial<Known> = {}): Known => ({
  service: "pier",
  place: "https://pier.example",
  id: `person-${(made += 1)}`,
  ...more,
});
export const met = (who: Known, how: Exclude<How, "named"> = "seen"): Appearance => ({ how, who });
const DAY = Duration.toMillis("1 day");
const daysAgo = (days: number) => Effect.map(Clock.currentTimeMillis, (now) => now - days * DAY);

/** What a store of contacts promises, wherever it keeps them. */
export const contactStoreContract = <E>(where: Layer.Layer<ContactStore | ContactGround, E>) => {
  layer(where)("a store of contacts", (it) => {
    /** The handles of these people, in the order of these. */
    const handlesOf = Effect.fnUntraced(function* (...people: ReadonlyArray<Known>) {
      const all = yield* (yield* ContactStore).handles.all;
      return people.map(({ id }) => all.find(({ who }) => who.id === id));
    });
    /** Takes in somebody new, and answers with their contact. */
    const known = Effect.fnUntraced(function* (who: Known, zoneIds: ReadonlyArray<ZoneId> = []) {
      const { handles } = yield* ContactStore;
      const [id] = yield* handles.idsOf([who]);
      const contactId = yield* Effect.fromNullishOr(id);
      yield* handles.know(who, contactId, zoneIds);
      return contactId;
    });
    const rowOf = Effect.fnUntraced(function* (id: ContactId) {
      const [row] = yield* (yield* ContactStore).contacts.lock([id]);
      return row;
    });

    it.effect("takes in who comes up, each once, with what was said of them last", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ContactStore, yield* ContactGround];
        const [zoneId, other] = [yield* ground.zone, yield* ground.zone];
        const [here, there, beside] = [
          yield* ground.thread(zoneId),
          yield* ground.thread(other),
          yield* ground.thread(other),
        ];
        const [ann, robot] = [somebody({ handle: "ann" }), somebody({ handle: "deploys", isBot: true })];
        const wanted = yield* store.handles.idsOf([robot, ann]);
        yield* ground.meet(here, [met(ann), met(robot, "given")], yield* daysAgo(2));
        yield* ground.meet(there, [met({ ...ann, handle: "ann-new", name: "Ann" })], yield* daysAgo(1));
        // Threads are gone through in any order.
        yield* ground.meet(beside, [met({ ...ann, handle: "ann-old", placeName: "The pier" })], yield* daysAgo(3));
        const [ofAnn, ofRobot] = yield* handlesOf(ann, robot);
        const row = yield* rowOf(yield* Effect.fromNullishOr(ofAnn?.contactId));
        expect(ofAnn?.who).toEqual({ ...ann, handle: "ann-new", name: "Ann", placeName: "The pier" });
        expect(ofAnn?.zoneIds).toEqual([zoneId, other].toSorted((one, two) => (one < two ? -1 : 1)));
        expect(ofRobot).toMatchObject({ who: robot, zoneIds: [zoneId] });
        expect(wanted).toEqual([ofRobot?.contactId, ofAnn?.contactId]);
        expect(yield* store.handles.idsOf([robot, ann])).toEqual(wanted);
        expect(row).toEqual({ id: ofAnn?.contactId, name: null, note: "", isMe: false, isBot: null, isKept: false });
      }),
    );

    it.effect("weighs how much somebody is spoken with in each zone, and tells where", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ContactStore, yield* ContactGround];
        const [zoneId, other] = [yield* ground.zone, yield* ground.zone];
        const [one, two] = [yield* ground.thread(zoneId), yield* ground.thread(other)];
        const ann = somebody();
        const contactId = yield* known(ann);
        const [old, late] = [yield* daysAgo(14), yield* daysAgo(1)];
        yield* ground.meet(one, [met(ann, "wrote")], old);
        yield* ground.meet(one, [met(ann)], late);
        yield* ground.meet(two, [{ how: "named", contactId }], old);
        const uses = (yield* store.appeared.uses).filter((use) => use.contactId === contactId);
        const inZone = uses.find((use) => use.zoneId === zoneId);
        expect(uses).toHaveLength(2);
        // Each use weighs half as much after two weeks, and who was only seen weighs nothing.
        expect(inZone?.weight).toBeCloseTo(0.5, 3);
        expect(uses.find((use) => use.zoneId === other)?.weight).toBeCloseTo(0.5, 3);
        const cameUp = yield* store.appeared.cameUp(contactId);
        expect(cameUp.map(({ threadId, how }) => [threadId, how])).toEqual([
          [one, "seen"],
          [two, "named"],
        ]);
        expect([yield* store.appeared.hasWriter(one), yield* store.appeared.hasWriter(two)]).toEqual([true, false]);
      }),
    );

    it.effect("keeps what is known by hand, and adds the zones where somebody was met", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ContactStore, yield* ContactGround];
        const [zoneId, other] = [yield* ground.zone, yield* ground.zone];
        const ann = somebody({ handle: "ann", isBot: false });
        const id = yield* known(ann, [zoneId]);
        const { handle: _handle, isBot: _isBot, ...bare } = ann;
        // Somebody else may not take over the handle.
        yield* store.handles.know({ ...bare, name: "Ann" }, yield* known(somebody()), [other]);
        const [first] = yield* store.handles.of(id);
        const handle = yield* store.handles.get(yield* Effect.fromNullishOr(first?.id));
        yield* store.contacts.save({ id, name: "Anna", note: "Leads.", isBot: true });
        const saved = yield* rowOf(id);
        expect(first).toMatchObject({ contactId: id, who: { ...ann, name: "Ann" } });
        expect(new Set(first?.zoneIds)).toEqual(new Set([zoneId, other]));
        expect(handle).toEqual(first);
        expect(saved).toMatchObject({ name: "Anna", note: "Leads.", isBot: true, isKept: true });
      }),
    );

    it.effect("has the person once, and removes all others with what is a part of them", () =>
      Effect.gen(function* () {
        const { contacts, handles, proposals } = yield* ContactStore;
        const [me, again] = [yield* contacts.me, yield* contacts.me];
        const myself = yield* Effect.fromNullishOr(me);
        const [ann, ben] = [somebody(), somebody()];
        const [one, two] = [yield* known(ann), yield* known(ben)];
        const three = yield* Effect.fromNullishOr(yield* contacts.make);
        yield* contacts.setPartOf(two, one);
        yield* contacts.setPartOf(three, two);
        const roots = yield* Effect.forEach([one, two, three], contacts.rootOf);
        const parts = yield* contacts.partsOf(one);
        const listed = (yield* contacts.all).map(({ id }) => id).filter((id) => [one, two, three].includes(id));
        yield* proposals.add({
          contactId: myself,
          about: { _tag: "Same", otherId: two },
          reason: "It seems so",
          threadId: null,
          isFromOutside: false,
        });
        yield* contacts.setPartOf(three, null);
        yield* contacts.remove(one);
        yield* contacts.remove(myself);
        const left = yield* Effect.forEach([one, two, three, myself], contacts.rootOf);
        expect(again).toBe(me);
        expect(yield* rowOf(myself)).toMatchObject({ isMe: true, isKept: true });
        expect(roots).toEqual([one, one, one]);
        expect(new Set(parts)).toEqual(new Set([two, three]));
        expect(listed).toEqual([one]);
        expect(left).toEqual([undefined, undefined, three, myself]);
        expect(yield* handlesOf(ann, ben)).toEqual([undefined, undefined]);
        expect((yield* proposals.all()).filter(({ reason }) => reason === "It seems so")).toEqual([]);
        expect((yield* handles.idsOf([ann])).length).toBe(1);
      }),
    );

    it.effect("knows what was made one, also once that was undone", () =>
      Effect.gen(function* () {
        const { contacts, handles, joins } = yield* ContactStore;
        const [ann, ben] = [somebody(), somebody()];
        const [one, two, above] = [yield* known(ann), yield* known(ben), yield* known(somebody())];
        const [moved] = yield* handles.of(two);
        const handleId = yield* Effect.fromNullishOr(moved?.id);
        const join = {
          intoId: one,
          joinedId: two,
          handleIds: [handleId],
          nameBefore: null,
          nameAfter: "Ben",
          noteBefore: "",
          noteAfter: "Away",
          by: "agent" as const,
        };
        yield* handles.move([handleId], one);
        yield* contacts.setPartOf(two, one);
        yield* joins.add(join);
        // What it is a part of now may be a part of another by then.
        yield* contacts.setPartOf(one, above);
        const [found, ...others] = yield* joins.all(above);
        const id = yield* Effect.fromNullishOr(found?.id);
        const ofOne = yield* joins.all(one);
        yield* joins.end(id);
        expect(found).toMatchObject({ ...join, contactId: above });
        expect([others, ofOne]).toEqual([[], []]);
        expect(yield* handles.of(one)).toHaveLength(2);
        expect((yield* joins.all()).some((left) => left.id === id)).toBe(false);
        expect([yield* joins.wereOne(two, one), yield* joins.wereOne(one, two)]).toEqual([true, false]);
      }),
    );

    it.effect("has what was proposed, the oldest first, and decides each once", () =>
      Effect.gen(function* () {
        const [{ contacts, proposals }, ground] = [yield* ContactStore, yield* ContactGround];
        const threadId = yield* ground.thread(yield* ground.zone);
        const [one, two, into] = [yield* known(somebody()), yield* known(somebody()), yield* known(somebody())];
        const ours = (state?: "open" | "refused") =>
          Effect.map(proposals.all(state), (all) => all.filter((proposal) => proposal.threadId === threadId));
        const plain = { reason: "Their page says so", threadId, isFromOutside: true };
        yield* proposals.add({ ...plain, contactId: one, about: { _tag: "Same", otherId: two } });
        yield* proposals.add({ ...plain, contactId: two, about: { _tag: "Note", note: "On Mondays" } });
        yield* contacts.setPartOf(two, into);
        const [same, note] = yield* ours();
        const id = yield* Effect.fromNullishOr(same?.id);
        const decided = [yield* proposals.decide(id, "refused"), yield* proposals.decide(id, "agreed")];
        expect(same).toMatchObject({ ...plain, contactId: one, about: { _tag: "Same", otherId: into }, state: "open" });
        expect(note).toMatchObject({ contactId: into, about: { _tag: "Note", note: "On Mondays" } });
        expect(decided).toEqual([true, false]);
        expect((yield* ours("open")).map((left) => left.id)).toEqual([note?.id]);
        expect((yield* ours("refused")).map((left) => left.id)).toEqual([id]);
      }),
    );

    it.effect("asks once for the address of who matters, and finds the same in another place", () =>
      Effect.gen(function* () {
        const [{ contacts, handles }, ground] = [yield* ContactStore, yield* ContactGround];
        const threadId = yield* ground.thread(yield* ground.zone);
        const [given, seen, robot, elsewhere, beside] = [
          somebody(),
          somebody(),
          somebody({ isBot: true }),
          somebody({ place: "https://other.example" }),
          somebody(),
        ];
        const all = [met(given, "given"), met(seen), met(robot, "wrote"), met(elsewhere), met(beside, "wrote")];
        yield* ground.meet(threadId, all, yield* daysAgo(1));
        const [first, , , other, third] = yield* handlesOf(given, seen, robot, elsewhere, beside);
        const [one, two, near] = [
          yield* Effect.fromNullishOr(first),
          yield* Effect.fromNullishOr(other),
          yield* Effect.fromNullishOr(third),
        ];
        yield* contacts.keep(two.contactId);
        const people = new Set([given, seen, robot, elsewhere, beside].map(({ id }) => id));
        const unasked = Effect.map(handles.unaskedAddresses(1000), (found) =>
          found.flatMap(({ who }) => (people.has(who.id) ? [who.id] : [])),
        );
        const before = yield* unasked;
        const [mark, none] = [crypto.randomUUID(), undefined];
        yield* handles.noteAddress(one.id, none);
        const nobody = yield* handles.sameAddress(one.id);
        yield* handles.noteAddress(one.id, mark);
        yield* handles.noteAddress(two.id, mark);
        // The same address in the same place is none that two services have confirmed.
        yield* handles.noteAddress(near.id, mark);
        expect(new Set(before)).toEqual(new Set([given.id, elsewhere.id, beside.id]));
        expect(yield* handles.unaskedAddresses(0)).toEqual([]);
        expect(yield* unasked).toEqual([]);
        expect(nobody).toEqual([]);
        expect(yield* handles.sameAddress(one.id)).toEqual([two.contactId]);
        expect(new Set(yield* handles.sameAddress(two.id))).toEqual(new Set([one.contactId, near.contactId]));
      }),
    );

    it.effect("lets go of who was only seen, in one thread and long ago, and of nobody else", () =>
      Effect.gen(function* () {
        const [{ contacts, proposals }, ground] = [yield* ContactStore, yield* ContactGround];
        const [one, other] = [yield* ground.thread(yield* ground.zone), yield* ground.thread(yield* ground.zone)];
        const people = {
          old: somebody(),
          given: somebody(),
          twice: somebody(),
          kept: somebody(),
          proposed: somebody(),
          part: somebody(),
          whole: somebody(),
          late: somebody(),
        };
        const { given, late, ...seen } = people;
        const left = Effect.map(handlesOf(...Object.values(people)), (rows) =>
          Object.keys(people).filter((_, at) => rows[at] !== undefined),
        );
        const contactOf = Effect.fnUntraced(function* (who: Known) {
          const [row] = yield* handlesOf(who);
          return yield* Effect.fromNullishOr(row?.contactId);
        });
        yield* ground.meet(
          one,
          [...Object.values(seen).map((who) => met(who)), met(given, "given")],
          yield* daysAgo(0),
        );
        yield* ground.meet(other, [met(people.twice)], yield* daysAgo(0));
        yield* contacts.keep(yield* contactOf(people.kept));
        yield* contacts.setPartOf(yield* contactOf(people.part), yield* contactOf(people.whole));
        yield* proposals.add({
          contactId: yield* contactOf(people.proposed),
          about: { _tag: "Note", note: "Knows the tides" },
          reason: "They said so",
          threadId: null,
          isFromOutside: false,
        });
        yield* ground.pass(80);
        yield* ground.meet(one, [met(late)], yield* daysAgo(0));
        yield* contacts.forgetUnkept;
        const early = yield* left;
        yield* ground.pass(11);
        yield* contacts.forgetUnkept;
        const after = yield* left;
        // Filled anew from what threads say, it has nobody back who was only seen so long ago.
        yield* ground.meet(one, [met(people.old)], yield* daysAgo(91));
        const again = yield* left;
        yield* ground.meet(one, [met(people.old, "given")], yield* daysAgo(91));
        expect(early).toEqual(Object.keys(people));
        expect(after).toEqual(Object.keys(people).filter((name) => name !== "old"));
        expect(again).toEqual(after);
        expect(yield* left).toEqual(early);
      }),
    );
  });
};

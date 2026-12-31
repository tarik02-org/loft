import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import { levelsOf, settle } from "./rules.ts";
import type { Fields, Rule, Writing } from "./rules.ts";

const writing = (person: Partial<Writing["person"]> = {}, place: Partial<Writing["place"]> = {}): Writing => ({
  person: { userId: "anna", kind: "member", isOwner: false, ...person },
  place: { id: "general", isDirect: false, ...place },
});
const may = (rules: ReadonlyArray<Rule>, who: Writing) => settle(rules, who).may;
const inPlace = (says: Partial<Fields>): Rule => ({ about: { _tag: "Place", place: "general" }, says });
const ofAnna = (says: Partial<Fields>): Rule => ({ about: { _tag: "Person", userId: "anna" }, says });

it("says what holds where nobody has said anything, and which rule says so", () => {
  const channel = settle([], writing());
  expect(channel).toEqual({
    listensTo: { value: "everybody", from: { _tag: "Everywhere" } },
    hears: { value: "mentions", from: { _tag: "Everywhere" } },
    goesTo: { value: "newThread", from: { _tag: "Everywhere" } },
    project: { value: null, from: { _tag: "Everywhere" } },
    may: { value: "colleague", from: { _tag: "Everywhere" } },
    approvals: { value: "direct", from: { _tag: "Everywhere" } },
    always: { value: "loft", from: { _tag: "Everywhere" } },
    writesFirst: { value: null, from: { _tag: "Everywhere" } },
    reportsTo: { value: null, from: { _tag: "Everywhere" } },
  });
  const direct = settle([], writing({ isOwner: true }, { isDirect: true }));
  expect([direct.hears, direct.goesTo]).toEqual([
    { value: "everything", from: { _tag: "Direct" } },
    { value: "inbox", from: { _tag: "Direct" } },
  ]);
});

it("has one thread for a group where nothing else is said, and one for each mention anywhere else", () => {
  const inGroup = writing({}, { isGroup: true });
  expect(settle([], inGroup).goesTo.value).toBe("placeThread");
  expect(settle([], writing()).goesTo.value).toBe("newThread");
  expect(settle([{ about: { _tag: "Everywhere" }, says: { goesTo: "newThread" } }], inGroup).goesTo.value).toBe(
    "newThread",
  );
});

const chosen = (end: number) =>
  ({ _tag: "Thread", threadId: ThreadId.make(`00000000-0000-4000-8000-00000000000${end}`) }) as const;
it.each([{ userId: "anna" }, { kind: "guest" }, { isOwner: true }] as const)(
  "sends all of a place to its one thread, whatever a rule says of who writes (%o)",
  (who) => {
    const [one, other] = [chosen(1), chosen(2)];
    const at = (goesTo: Fields["goesTo"], says: Partial<Fields>, isGroup = true) => {
      const theirs = (["guest", "owner"] as const).map((kind) => ({
        about: { _tag: "Kind" as const, kind },
        says: { goesTo },
      }));
      return settle([ofAnna({ goesTo }), ...theirs, inPlace(says)], writing({ userId: "robin", ...who }, { isGroup }))
        .goesTo;
    };
    for (const goesTo of ["newThread", "placeThread", other] as const) {
      expect(at(goesTo, { goesTo: one })).toEqual({ value: one, from: { _tag: "Place", place: "general" } });
      // A group is one conversation where nothing is said of it.
      expect(at(goesTo, {})).toEqual({ value: "placeThread", from: { _tag: "Everywhere" } });
    }
    // Where each mention has a thread of its own, those of somebody can go elsewhere.
    expect(at(other, { goesTo: "newThread" }).value).toEqual(other);
    expect(at(other, {}, false).value).toEqual(other);
  },
);

it("has reports of a place go where that is said of the place, whoever writes there", () => {
  const reportsTo = ProjectId.make("00000000-0000-4000-8000-000000000001");
  const elsewhere = ProjectId.make("00000000-0000-4000-8000-000000000002");
  const rules = [ofAnna({ reportsTo: elsewhere }), inPlace({ reportsTo })];
  expect(settle(rules, writing()).reportsTo).toMatchObject({ value: reportsTo, from: { _tag: "Place" } });
  expect(settle(rules, writing({}, { id: "another" })).reportsTo.value).toBeNull();
});

it("keeps everybody else out of the owner's one thread", () => {
  const rules: ReadonlyArray<Rule> = [{ about: { _tag: "Everywhere" }, says: { goesTo: "inbox" } }];
  expect(settle(rules, writing()).goesTo).toEqual({ value: "placeThread", from: { _tag: "Everywhere" } });
  expect(settle(rules, writing({ isOwner: true })).goesTo.value).toBe("inbox");
});

it("brings somebody's direct chat into a chosen thread only by a rule about them", () => {
  const goesTo = { _tag: "Thread", threadId: ThreadId.make("00000000-0000-4000-8000-000000000001") } as const;
  const inDirect = (about: Rule["about"], isOwner = false) =>
    settle([{ about, says: { goesTo } }], writing({ userId: "u-anna", isOwner }, { isDirect: true })).goesTo.value;
  expect(settle([{ about: { _tag: "Everywhere" }, says: { goesTo } }], writing()).goesTo.value).toEqual(goesTo);
  expect(inDirect({ _tag: "Direct" })).toBe("placeThread");
  expect(inDirect({ _tag: "Kind", kind: "member" })).toBe("placeThread");
  expect(inDirect({ _tag: "Person", userId: "u-anna" })).toEqual(goesTo);
  expect(inDirect({ _tag: "Direct" }, true)).toEqual(goesTo);
});

it.each([
  ["guest", "nothing"],
  ["stranger", "nothing"],
  ["bot", "nothing"],
  ["member", "colleague"],
] as const)("lets a %s have done: %s", (kind, value) => {
  expect(may([], writing({ kind })).value).toBe(value);
});

it("asks the person first, then the place, then everywhere", () => {
  const place = inPlace({ hears: "everything", goesTo: "placeThread" });
  const all: ReadonlyArray<Rule> = [{ about: { _tag: "Everywhere" }, says: { hears: "nothing" } }, place];
  expect(settle(all, writing()).hears.value).toBe("everything");
  expect(settle(all, writing({}, { id: "other" })).hears.value).toBe("nothing");
  expect(settle([...all, ofAnna({ hears: "nothing" })], writing()).hears).toEqual({
    value: "nothing",
    from: { _tag: "Person", userId: "anna" },
  });
});

it("holds the narrower of what a person and a place may", () => {
  const narrowPlace = [inPlace({ may: "nothing" }), ofAnna({ may: "work" })];
  expect(may(narrowPlace, writing())).toEqual({ value: "nothing", from: { _tag: "Place", place: "general" } });
  const both = [inPlace({ may: "colleague" }), ofAnna({ may: "ask" })];
  const from = { _tag: "Person", userId: "anna" };
  expect(may(both, writing())).toEqual({ value: "ask", and: "colleague", from });
  expect(levelsOf({ may: may(both, writing()) })).toEqual(["ask", "colleague"]);
  expect(may([inPlace({ may: "ask" }), ofAnna({ may: "ask" })], writing())).toEqual({ value: "ask", from });
  // A place that is open to all opens nothing to a guest.
  expect(may([inPlace({ may: "full" })], writing({ kind: "guest" })).value).toBe("nothing");
});

it("lets the owner do the same in each place, and takes nobody else for them", () => {
  const all = [inPlace({ may: "nothing" })];
  expect(may(all, writing({ isOwner: true })).value).toBe("asOwner");
  expect(may([ofAnna({ may: "asOwner" })], writing()).value).toBe("colleague");
  expect(may([inPlace({ may: "asOwner" })], writing({ kind: "bot" })).value).toBe("nothing");
});

it("keeps how often a channel is read with what is heard there", () => {
  const hears = { _tag: "Bundled", minutes: 10 } as const;
  expect(settle([inPlace({ hears })], writing()).hears).toEqual({
    value: hears,
    from: { _tag: "Place", place: "general" },
  });
  expect(settle([inPlace({ hears }), ofAnna({ hears: "nothing" })], writing()).hears.value).toBe("nothing");
});

it("has people of a group be as members where the person listens to all of them, and nobody else where not", () => {
  const stranger = writing({ kind: "stranger" });
  const all = [inPlace({ listensTo: "everybody" })];
  expect(may(all, stranger).value).toBe("colleague");
  // Neither elsewhere, nor where a rule says less.
  expect(may(all, writing({ kind: "stranger" }, { id: "other" })).value).toBe("nothing");
  expect(may([...all, ofAnna({ may: "nothing" })], stranger).value).toBe("nothing");
  const mine = [inPlace({ listensTo: "me" }), ofAnna({ may: "colleague" })];
  expect(may(mine, stranger)).toEqual({ value: "nothing", from: { _tag: "Place", place: "general" } });
  // Whoever is the owner is listened to all the same.
  expect(may([inPlace({ listensTo: "me" })], writing({ isOwner: true })).value).toBe("asOwner");
});

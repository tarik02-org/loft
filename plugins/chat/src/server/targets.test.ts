import { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import { ConnectionId } from "../contract/Chat.ts";
import { MarkId } from "./store/marks.ts";
import { TieId } from "./store/ties.ts";
import type { OpenPlace } from "./firstPlaces.ts";
import { freeName, placeNamed, slugOf } from "../names.ts";
import { targetOf } from "./targets.ts";
import type { TurnNow } from "./telling.ts";

const tie = (name: string, channel?: string): OpenPlace => ({
  id: TieId.make(name),
  connectionId: ConnectionId.make("quay:harbour"),
  place: `quay:${name}`,
  channel: channel ?? `quay:${name}`,
  threadId: ThreadId.make("00000000-0000-4000-8000-000000000001"),
  name,
  called: `#${name}`,
  awaited: null,
  reached: null,
  unread: [],
  owes: null,
  owesTurn: null,
  isWriting: false,
  isFirst: false,
  isOwners: false,
  isOnAsk: false,
  paid: null,
  lastId: "1",
});
const ties = [tie("harbour", "quay:c1"), tie("pier"), tie("anna")];
const to = (name: string, isInChannel = false, on?: string) => ({
  to: name,
  isInChannel,
  on,
  quote: undefined,
  forwards: undefined,
  reaction: undefined,
  text: "Six.",
});
const forward = (name: string, ...forwards: ReadonlyArray<string>) => ({ ...to(name), forwards, text: "" });
const markIn = (id: string, name: string) => ({ id: MarkId.make(id), tieId: TieId.make(name) });

const MINE: TurnNow = { ordinal: 1, hasPerson: true, lastSentAs: null, places: [], isPersonsAlone: true };
const ANNAS: TurnNow = { ...MINE, hasPerson: false, places: ["harbour"], isPersonsAlone: false };

it("lets the person have the agent write to any place of the thread", () => {
  expect(targetOf(to("pier"), MINE, ties)).toMatchObject({ _tag: "Place", place: "quay:pier" });
  expect(targetOf(to("#Pier"), MINE, ties)).toMatchObject({ _tag: "Place", place: "quay:pier" });
  expect(targetOf(to("harbour", true), MINE, ties)).toMatchObject({ _tag: "Place", place: "quay:c1" });
});

it("answers somebody else where the turn is from, and nowhere else", () => {
  expect(targetOf(to("harbour"), ANNAS, ties)).toMatchObject({ _tag: "Place", place: "quay:harbour" });
  expect(targetOf(to("pier"), ANNAS, ties)._tag).toBe("Refused");
  expect(targetOf(to("harbour", true), ANNAS, ties)._tag).toBe("Refused");
});

it("goes by the narrowest who has a hand in the turn, and by nobody's word for an agent that goes on by itself", () => {
  expect(targetOf(to("pier"), { ...ANNAS, hasPerson: true }, ties)._tag).toBe("Refused");
  expect(targetOf(to("pier"), { ...MINE, hasPerson: false }, ties)._tag).toBe("Refused");
  expect(targetOf(to("pier"), { ...MINE, hasPerson: false, places: ["pier"] }, ties)._tag).toBe("Place");
});

it("writes first at the word of the person or by itself, and in no turn that is from somewhere else", () => {
  const all = [...ties, { ...tie("team"), isFirst: true }];
  const inTeam = (turn: TurnNow) => targetOf(to("team"), turn, all)._tag;
  const bySelf = { ...MINE, hasPerson: false };
  expect([inTeam(MINE), inTeam(bySelf), inTeam({ ...MINE, places: ["pier"] })]).toEqual(["Place", "Place", "Place"]);
  // The second is of what others say in a place, and that nobody has said to the agent.
  expect([inTeam(ANNAS), inTeam({ ...bySelf, places: ["pier"] })]).toEqual(["Refused", "Refused"]);
  expect(targetOf(to("pier"), bySelf, all)).toMatchObject({ why: expect.stringContaining('It can go to "team".') });
});

it("always writes to the person's own chat, and brings nothing of others there that it may not forward", () => {
  const all = [...ties, { ...tie("direct", "quay:c2"), isOwners: true }];
  const bySelf = { ...MINE, hasPerson: false };
  const inDirect = (turn: TurnNow, isInChannel = false) => targetOf(to("direct", isInChannel), turn, all)._tag;
  expect([inDirect(ANNAS), inDirect(bySelf), inDirect(ANNAS, true)]).toEqual(["Place", "Place", "Place"]);
  expect(targetOf(to("pier"), ANNAS, all)).toMatchObject({ why: expect.stringContaining('to "harbour", "direct".') });
  const marked = [markIn("7", "pier")];
  expect(targetOf(forward("direct", "7"), ANNAS, all, marked)._tag).toBe("Refused");
});

it("writes to the person's own chat where no rule lets it, only in turns that are for what they wanted", () => {
  const all = [...ties, { ...tie("direct", "quay:c2"), isFirst: true, isOwners: true, isOnAsk: true }];
  const inDirect = (turn: TurnNow) => targetOf(to("direct"), turn, all)._tag;
  const bySelf = { ...MINE, hasPerson: false };
  expect([inDirect(MINE), inDirect({ ...bySelf, isPersonsWork: true })]).toEqual(["Place", "Place"]);
  expect([inDirect(bySelf), inDirect(ANNAS), inDirect({ ...ANNAS, hasPerson: true })]).toEqual([
    "Refused",
    "Refused",
    "Refused",
  ]);
});

it("answers below a message there where the turn is from, also where it may not write there by itself", () => {
  const all = [...ties, { ...tie("direct-2", "quay:c2"), isOwners: true, isOnAsk: true }];
  const inBelow = (turn: TurnNow) => targetOf(to("direct-2"), turn, all);
  const bySelf = { ...MINE, hasPerson: false };
  expect([inBelow({ ...bySelf, places: ["direct-2"] })._tag, inBelow(MINE)._tag]).toEqual(["Place", "Place"]);
  expect(inBelow(bySelf)).toMatchObject({ why: expect.not.stringContaining("It can go to") });
  expect(inBelow(ANNAS)).toMatchObject({ why: expect.not.stringMatching(/It can go to .*direct-2/) });
});

it("refuses a place that is not there, and takes silence for what it is", () => {
  expect(targetOf(to("quay"), MINE, ties)).toMatchObject({ _tag: "Refused" });
  expect(targetOf(to(""), MINE, ties)._tag).toBe("Refused");
  expect(targetOf(to("nobody"), ANNAS, ties)).toEqual({ _tag: "Nobody" });
});

it("answers a message of the place that it goes to, and of no other, at anybody's word", () => {
  const marked = [markIn("7", "harbour")];
  expect(targetOf(to("harbour", false, "7"), ANNAS, ties, marked)).toMatchObject({ place: "quay:harbour" });
  expect(targetOf(to("pier", false, "7"), MINE, ties, marked)._tag).toBe("Refused");
  expect(targetOf(to("harbour", false, "8"), MINE, ties, marked)._tag).toBe("Refused");
  // It goes no further than without.
  expect(targetOf(to("pier", false, "7"), ANNAS, ties, [markIn("7", "pier")])._tag).toBe("Refused");
});

it("lets only the person have something forwarded from one place to another", () => {
  const marked = [markIn("7", "pier"), markIn("8", "harbour"), markIn("9", "elsewhere")];
  expect(targetOf(forward("harbour", "7", "8"), MINE, ties, marked)).toMatchObject({ place: "quay:harbour" });
  // Anna is answered in the harbour, and cannot read what stands at the pier.
  expect(targetOf(forward("harbour", "8"), ANNAS, ties, marked)._tag).toBe("Place");
  expect(targetOf(forward("harbour", "8", "7"), ANNAS, ties, marked)._tag).toBe("Refused");
  expect(targetOf(forward("pier", "8"), ANNAS, ties, marked)._tag).toBe("Refused");
  expect(targetOf(forward("harbour", "7"), { ...ANNAS, hasPerson: true }, ties, marked)._tag).toBe("Refused");
});

it("forwards nothing that is in no place of the thread, or that is not named", () => {
  const marked = [markIn("9", "elsewhere")];
  for (const names of [["9"], ["10"], []]) {
    expect(targetOf(forward("pier", ...names), MINE, ties, marked)._tag).toBe("Refused");
  }
});

it("gives each place of a thread a name of its own", () => {
  expect(slugOf("#Harbour Ops!")).toBe("harbour-ops");
  expect(freeName("Порт", [])).toBe("порт");
  expect(freeName("harbour", ["harbour", "harbour-2"])).toBe("harbour-3");
  expect(freeName("Nobody", [])).toBe("nobody-2");
  expect(freeName("…", [])).toBe("chat");
});

it("tells two places apart whose long names begin alike", () => {
  const long = "A harbour with a name that is longer than any agent writes";
  const first = freeName(long, []);
  const second = freeName(long, [first]);
  const all = [{ name: first }, { name: second }];
  expect([first, second].map((name) => placeNamed(all, name)?.name)).toEqual([first, second]);
  expect([first, second].map((name) => placeNamed(all, `#${name}`)?.name)).toEqual([first, second]);
  // One from before may be longer than names are now.
  const before = `${first}-2`;
  expect(placeNamed([{ name: first }, { name: before }], before)?.name).toBe(before);
});

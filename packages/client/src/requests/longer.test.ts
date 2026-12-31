import { thingsInSentence } from "@loft/domain/accessWords";
import type { Thing } from "@loft/domain/Permission";
import { ProjectId } from "@loft/domain/Project";
import { ByHandId } from "@loft/domain/ByHand";
import type { ByHand, Lasting, Longer } from "@loft/domain/ByHand";
import { CallId } from "@loft/domain/CallId";
import { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import { begunIn, endInWords, isTakenBack, lastingFrom, placesAround } from "#/requests/longer.ts";

const NOON = new Date(2026, 11, 27, 12).getTime();
const HOUR = 3_600_000;

it("ends what is for today with the day of whoever says it", () => {
  const midnight = new Date(2026, 11, 28).getTime();
  expect(lastingFrom("today", NOON)).toEqual({ _tag: "Until", as: "today", endsAt: midnight });
  expect(lastingFrom("week", NOON)).toMatchObject({ endsAt: NOON + 7 * 24 * HOUR });
  expect(endInWords(midnight, NOON)).toBe("until tonight");
  expect(endInWords(NOON + 40 * 60_000, NOON)).toBe("for 40 minutes more");
  expect(endInWords(NOON + 24 * HOUR, NOON)).toBe("for 1 day more");
  expect(endInWords(null, NOON)).toBe("for good");
});

it("knows leave that was taken back from what is over by itself", () => {
  const thing: Thing = { _tag: "Own", what: "commands" };
  const threadId = ThreadId.make("a");
  const at = { word: "allow", threadId, now: NOON } as const;
  const longer = (lasting: Lasting): Longer => ({ things: [thing], place: { _tag: "Thread" }, lasting });
  const held: ByHand = {
    id: ByHandId.make("one"),
    thing,
    word: "allow",
    place: { _tag: "Thread", threadId },
    endsAt: null,
    saidAt: 0,
  };
  expect(isTakenBack([held], longer({ _tag: "Good" }), at)).toBe(false);
  expect(isTakenBack([], longer({ _tag: "Good" }), at)).toBe(true);
  expect(isTakenBack([], longer(lastingFrom("hour", NOON)), at)).toBe(true);
  expect(isTakenBack([], longer(lastingFrom("hour", NOON - 2 * HOUR)), at)).toBe(false);
  expect(isTakenBack([], longer({ _tag: "Turn" }), at)).toBe(false);
});

const under = (threadId: ThreadId) => ({ threadId, callId: CallId.make("c") });
it("finds the thread that a work was begun in, where what is said for it is kept", () => {
  const [top, middle, last] = ["top", "middle", "last"].map((id) => ThreadId.make(id)) as [
    ThreadId,
    ThreadId,
    ThreadId,
  ];
  const threads = [
    { id: top, parent: null },
    { id: middle, parent: under(top) },
    { id: last, parent: under(middle) },
  ];
  expect([last, top].map((id) => begunIn(threads, id))).toEqual([top, top]);
});

it("names the places from the thread outwards, and no zone where there is none", () => {
  const projects = ["Night watch", "Harbour"].map((name) => ({ id: ProjectId.make(name), name }));
  expect(placesAround(projects, { name: "Work" }).map(({ words }) => words)).toEqual([
    "in this thread",
    "in Harbour",
    "in Night watch",
    "in all of Work",
    "everywhere",
  ]);
  expect(placesAround([], undefined).map(({ id }) => id)).toEqual(["thread", "everywhere"]);
});

it("speaks of things as within a sentence", () => {
  const things: ReadonlyArray<Thing> = [
    { _tag: "Tool", tool: "tracker/create_issue" },
    { _tag: "Set", set: "tracker", category: "write" },
    { _tag: "Set", set: "tracker" },
    { _tag: "Own", what: "commands", target: "studio" },
    { _tag: "Equipment", ref: "env/studio" },
  ];
  expect(things.map((thing) => thingsInSentence([thing]))).toEqual([
    "create_issue",
    "tools that write on tracker",
    "all tools on tracker",
    "commands in studio",
    "adding studio",
  ]);
});

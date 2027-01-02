import { CallId } from "@loft/domain/CallId";
import type * as Thread from "@loft/domain/Thread";
import { SubscriptionId } from "@loft/domain/Subscription";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import { expect, it } from "vite-plus/test";

import { doingLine, placeLine, saidLine } from "./standingWords.ts";
import type { Doing } from "./standingWords.ts";

const now = 100 * 3_600_000;
const minutesAgo = (minutes: number) => now - minutes * 60_000;
const working: Doing = {
  state: "running",
  turn: { startedAt: minutesAgo(12), endedAt: null },
  calls: [],
  asked: undefined,
  waits: [],
};
const resting: Doing = {
  ...working,
  state: "idle",
  turn: { startedAt: minutesAgo(200), endedAt: minutesAgo(180) },
};
const called = (name: string, given: Thread.ToolCall["arguments"], minutes: number) => ({
  call: { callId: CallId.make(name), name, arguments: given },
  since: minutesAgo(minutes),
});
const event = (name: string): WaitsFor => ({
  _tag: "Event",
  name,
  since: 0,
  subscriptionId: SubscriptionId.make(name),
});

it("says what an agent does and for how long", () => {
  expect(doingLine(working, now)).toBe("At work for 12m.");
  const calls = [called("bash", { command: "pnpm test", description: "Run the tests" }, 8), called("read", {}, 0)];
  expect(doingLine({ ...working, calls }, now)).toBe('At work for 12m, in `bash` for 8m: "Run the tests", `read`.');
  expect(doingLine({ ...working, turn: undefined }, now)).toBeUndefined();
});

it("says which model it waits for, and until when", () => {
  const limit: WaitsFor = { _tag: "Limit", name: "north/opus to answer again", since: 0, at: now };
  const line = 'Waits for "north/opus to answer again", at 1970-01-05T04:00 UTC.';
  expect(doingLine({ ...working, waits: [event("a"), limit] }, now)).toBe(line);
  expect(doingLine({ ...working, turn: undefined, waits: [limit] }, now)).toBe(line);
});

it("says that it waits for the person, and since when it rests and what wakes it", () => {
  expect(doingLine({ ...working, asked: { question: "Which one?" } }, now)).toBe(
    'At work for 12m, waits for the person to answer "Which one?".',
  );
  expect(doingLine({ ...resting, asked: { question: undefined } }, now)).toBe("At rest for 3h, waits for the person.");
  expect(doingLine({ ...resting, waits: ["a", "b", "c", "d", "e"].map(event) }, now)).toBe(
    'At rest for 3h, until woken by "a", "b", "c", 2 more.',
  );
  expect(doingLine({ ...resting, state: "failed" }, now)).toBe("Failed, and at rest for 3h.");
});

it("says where it works, and how old that is where it is", () => {
  const head = {
    branch: "fix-login",
    commit: { id: "1a2b3c4", subject: 'fix: "sign in" again', at: minutesAgo(5) },
    uncommitted: 3,
    at: now,
  };
  const place = { environment: "oracle", path: "/home/me/app", head };
  expect(placeLine(place, now)).toBe(
    String.raw`Works at "oracle" in ` +
      "`/home/me/app`" +
      String.raw`, branch "fix-login", last commit 1a2b3c4 "fix: \"sign in\" again" 5m ago, 3 files not committed.`,
  );
  const old = { ...head, branch: null, commit: null, uncommitted: 0, at: minutesAgo(40) };
  expect(placeLine({ ...place, head: old }, now)).toBe(
    'Works at "oracle" in `/home/me/app`, on no branch, no commit yet, all committed (as of 40m ago).',
  );
  expect(placeLine({ environment: "oracle", path: undefined, head: undefined }, now)).toBe('Works at "oracle".');
});

const said = (text: string, position: number): Thread.Item => ({
  position,
  createdAt: 0,
  content: { _tag: "Assistant", text, thinking: "", toolCalls: [], error: null },
});
it("says the first line of what was said last", () => {
  expect(saidLine([said("Before", 1), said("\nIt is mended.\n\nThe rest", 2), said(" ", 3)])).toBe(
    'Said last: "It is mended."',
  );
  expect(saidLine([])).toBeUndefined();
});

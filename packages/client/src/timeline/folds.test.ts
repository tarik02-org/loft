import { CallId } from "@loft/domain/CallId";
import type * as Thread from "@loft/domain/Thread";
import { USUAL_LOOK } from "@loft/domain/ThreadView";
import { expect, it } from "vite-plus/test";

import { arranged, foldsIn, makeFolds } from "#/timeline/folds.ts";
import type { Part } from "#/timeline/folds.ts";
import { withSent } from "#/timeline/rows.ts";
import { timelineRows } from "#/timeline/makeTimeline.ts";
import type { Row } from "#/timeline/row.ts";
import { turnOf, itemAt, says, bash } from "#/testing/turns.ts";
import { lookWith } from "#/testing/looks.ts";

/** With calls of these names. */
const saysWith = (text: string, calls: ReadonlyArray<string> = []) =>
  says(
    text,
    calls.map((callId) => bash(callId)),
  );
const steer = (position: number) => itemAt(position, { _tag: "User", text: "Rather so" });

/** Two calls in a group, a word in between, and what the turn came to. */
const worked = turnOf([
  itemAt(1, { _tag: "User", text: "Do it" }),
  itemAt(2, saysWith("", ["one", "two"])),
  itemAt(3, saysWith("Half of it", ["three"])),
  itemAt(4, saysWith("Done")),
]);
const rowsWith = (open: ReadonlyArray<string>, turn = worked, look = USUAL_LOOK): ReadonlyArray<Row> =>
  timelineRows({
    turns: [turn],
    live: { partial: null, tools: [] },
    running: false,
    children: [],
    requests: [],
    look,
    expanded: new Set(open),
  });
const foldOf = (rows: ReadonlyArray<Row>) => rows.find(({ kind }) => kind === "turn-fold")?.id ?? "";
const TURN = foldOf(rowsWith([]));

/** Rows by their kinds, and places in brackets. */
const drawn = (parts: ReadonlyArray<Part>): string =>
  parts.map((part) => (part.kind === "row" ? part.row.kind : `[${drawn(part.parts)}]`)).join(" ");
const rowsIn = (parts: ReadonlyArray<Part>): ReadonlyArray<Row> =>
  parts.flatMap((part) => (part.kind === "row" ? [part.row] : rowsIn(part.parts)));
const placesIn = (parts: ReadonlyArray<Part>) => parts.flatMap((part) => (part.kind === "fold" ? [part.id] : []));

it("puts what a turn folds into a place before its answer, and what a group folds into one in that", () => {
  expect(drawn(foldsIn(rowsWith([])))).toBe("user turn-fold [] assistant []");
  expect(drawn(foldsIn(rowsWith([TURN])))).toBe("user turn-fold [work-toggle [] assistant work] assistant []");
  expect(drawn(foldsIn(rowsWith([TURN, "group:one"])))).toBe(
    "user turn-fold [work-toggle [work-group] assistant work] assistant []",
  );
});

it("has what goes on now beside what folds, also before there is anything in that", () => {
  const begun = timelineRows({
    turns: [turnOf([itemAt(1, { _tag: "User", text: "Do it" })], { state: "running" })],
    live: { partial: null, tools: [] },
    running: true,
    children: [],
    requests: [],
    look: USUAL_LOOK,
    expanded: new Set(),
  });
  expect(drawn(foldsIn(begun))).toBe("user working [] thinking []");
});

it("keeps the places while a turn is folded, and what is around them", () => {
  expect(placesIn(foldsIn(rowsWith([TURN])))).toEqual(placesIn(foldsIn(rowsWith([]))));
});

it("leaves out no row and changes no order", () => {
  const rows = rowsWith([TURN, "group:one"]);
  expect(rowsIn(foldsIn(rows))).toEqual(rows);
});

it("does not take what a person said in the middle into what folds before it", () => {
  const steered = turnOf([
    itemAt(1, { _tag: "User", text: "Do it" }),
    itemAt(2, saysWith("", ["one"])),
    steer(3),
    itemAt(4, saysWith("", ["two"])),
    itemAt(5, saysWith("Done")),
  ]);
  const folds = rowsWith([], steered).flatMap((row) => (row.kind === "turn-fold" ? [row.id] : []));
  expect(folds).toHaveLength(1);
  expect(drawn(foldsIn(rowsWith(folds, steered)))).toBe("user turn-fold [work] user [] work [] assistant []");
});

const BELOW = lookWith({ line: "below" });
const HIDDEN = lookWith({ line: "hidden" });

it("draws the line of a turn under its answer, and what it unfolds where it happened", () => {
  const next = [...rowsWith([], worked, BELOW), ...rowsWith([TURN], worked, BELOW)];
  expect(drawn(arranged(foldsIn(next)))).toBe(
    "user [] assistant [] turn-fold user [work-toggle [] assistant work] assistant [] turn-fold",
  );
  expect(drawn(arranged(foldsIn(rowsWith([TURN], worked, HIDDEN))))).toBe(
    "user [work-toggle [] assistant work] assistant []",
  );
});

it("draws the line of what goes on now under all else, also under what no agent has taken yet", () => {
  const rows = timelineRows({
    turns: [{ ...worked, items: worked.items.slice(0, -1), state: "running" }],
    live: { partial: null, tools: [] },
    running: true,
    children: [],
    requests: [],
    look: BELOW,
    expanded: new Set(),
  });
  const [user] = rows;
  const sent = user?.kind === "user" ? [{ ...user, id: "sent:one", item: undefined }] : [];
  const kinds = arranged(foldsIn(withSent(rows, sent))).flatMap((part) => (part.kind === "row" ? [part.row.kind] : []));
  expect(kinds.at(-1)).toBe("working");
  expect(kinds.slice(-3)).toEqual(["work-live", "user", "working"]);
});

const working: Thread.Turn = { ...worked, state: "running" };
const liveRows = timelineRows({
  turns: [working],
  live: { partial: null, tools: [] },
  running: true,
  children: [],
  requests: [],
  look: USUAL_LOOK,
  expanded: new Set(),
});
const leavingIn = (parts: ReadonlyArray<Part>) =>
  parts.flatMap((part) => (part.kind === "fold" && part.leaving !== undefined ? [drawn(part.leaving)] : []));

it("has what a turn did fold away when it ends by itself", () => {
  const foldsOf = makeFolds();
  expect(leavingIn(foldsOf(liveRows))).toEqual([]);
  const ended = foldsOf(rowsWith([]));
  expect(leavingIn(ended)).toEqual(["work-toggle [] assistant work"]);
  // Each has the row after it that it had, by which it had its room below.
  const [leaving] = ended.flatMap((part) => (part.kind === "fold" && part.leaving !== undefined ? [part.leaving] : []));
  const [last] = leaving?.toReversed().flatMap((part) => (part.kind === "row" ? [part] : [])) ?? [];
  expect(last?.next).toBe(liveRows[liveRows.findIndex((row) => row === last?.row) + 1]);
  expect(last?.next).toBeDefined();
  // For as long as the place is there, as it may be drawn more than once.
  expect(leavingIn(foldsOf(rowsWith([])))).toEqual(leavingIn(ended));
});

it("folds away what stood there where it stood, and of a turn that went on only what came since", () => {
  const items = [
    itemAt(1, { _tag: "User", text: "Do it" }),
    itemAt(2, saysWith("I begin", ["one"])),
    steer(3),
    itemAt(4, saysWith("I go on", ["two"])),
    itemAt(5, saysWith("And on", ["three"])),
    itemAt(6, saysWith("Done")),
  ];
  const rowsNow = (count: number, isRunning: boolean) =>
    timelineRows({
      turns: [turnOf(items.slice(0, count), isRunning ? { state: "running" } : {})],
      live: { partial: null, tools: [] },
      running: isRunning,
      children: [],
      requests: [],
      look: USUAL_LOOK,
      expanded: new Set(),
    });
  const foldsOf = makeFolds();
  foldsOf(rowsNow(6, true));
  // Before the message, and after it.
  expect(leavingIn(foldsOf(rowsNow(6, false)))).toEqual(["assistant work", "work assistant work"]);
  // It hears what a call came to that it went on without, and says more before another one.
  const heard = { callId: CallId.make("zero"), call: "call-1", name: "bash", state: "done", text: "" } as const;
  items.push(
    itemAt(7, { _tag: "Outcome", ...heard }),
    itemAt(8, saysWith("More", ["four"])),
    itemAt(9, saysWith("Done again")),
  );
  const resumed = foldsOf(rowsNow(9, true));
  expect(leavingIn(resumed)).toHaveLength(2);
  expect(leavingIn(foldsOf(rowsNow(9, false)))).toEqual([...leavingIn(resumed), "assistant"]);
});

it("shows the group that is opened within a folded turn", () => {
  const steered = turnOf([
    itemAt(1, { _tag: "User", text: "Do it" }),
    itemAt(2, saysWith("", ["one"])),
    steer(3),
    itemAt(4, saysWith("", ["two", "three"])),
    itemAt(5, saysWith("Done")),
  ]);
  const rows = rowsWith(["group:two"], steered);
  expect(drawn(foldsIn(rows))).toBe("user turn-fold [] user [] work-toggle [work-group] [] assistant []");
  expect(rowsIn(foldsIn(rows))).toEqual(rows);
});

it("folds nothing away of a turn that was over when the thread was opened", () => {
  expect(leavingIn(makeFolds()(rowsWith([])))).toEqual([]);
});

it("folds the open thought into the live line when a command starts", () => {
  const thinking = "The tide table is in the file.";
  const prompt = itemAt(1, { _tag: "User", text: "When is high water?" });
  const rows = (started: boolean) =>
    timelineRows({
      turns: [
        turnOf(started ? [prompt, itemAt(2, says("", [bash("read")], thinking))] : [prompt], { state: "running" }),
      ],
      live: { partial: started ? null : says("", [], thinking), tools: [] },
      running: true,
      children: [],
      requests: [],
      look: lookWith({ "content.thinking": "active" }),
      expanded: new Set(),
    });
  const folds = makeFolds();
  folds(rows(false));
  const next = rows(true);
  expect(next.at(-1)).toMatchObject({ kind: "work-live", thought: undefined });
  expect(leavingIn(folds(next))).toEqual(["work"]);
});

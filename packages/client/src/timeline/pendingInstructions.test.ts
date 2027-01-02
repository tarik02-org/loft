import type * as Thread from "@loft/domain/Thread";
import { USUAL_LOOK } from "@loft/domain/ThreadView";
import { expect, it } from "vite-plus/test";

import { itemAt, says, turnOf, userAt } from "#/testing/turns.ts";
import { timelineRows } from "#/timeline/makeTimeline.ts";
import { makeNames } from "#/timeline/names.ts";
import { isDelivered, pendingNote, withSaid } from "#/timeline/pendingInstructions.ts";
import type { Row, RowOf } from "#/timeline/row.ts";
import { isOnItsWay, waitingRows, withPending } from "#/timeline/rows.ts";

const SAID = { text: "Use tabs.", cleared: false };
const SPOKEN = turnOf([userAt(1, "hi"), itemAt(2, says("Yes"))]);
const WORKING = turnOf([userAt(1, "hi")], { state: "running" });
const NOTE = itemAt(4, { _tag: "Instructions", text: SAID.text });

const waiting = (...all: ReadonlyArray<Pick<Thread.WaitingMessage, "id" | "isHeld">>) =>
  waitingRows(
    all.map((message) => ({ ...message, at: 5, content: { _tag: "User", text: message.id, sentAs: message.id } })),
    false,
  );
const shown = (
  turns: ReadonlyArray<Thread.Turn>,
  isPending: boolean,
  sent: ReadonlyArray<RowOf<"user">> = [],
): ReadonlyArray<Row> => {
  const running = turns.at(-1)?.state === "running";
  const live: Thread.Live = { partial: null, tools: [] };
  const instructions = isPending ? pendingNote(SAID, { expanded: false, isSent: sent.some(isOnItsWay) }) : undefined;
  const rows = timelineRows({
    turns,
    live,
    running,
    children: [],
    requests: [],
    look: USUAL_LOOK,
    expanded: new Set(),
  });
  return withPending(rows, { turns, sent, live, running, handover: undefined, instructions });
};
const placeOf = (rows: ReadonlyArray<Row>) => rows.findIndex(({ kind }) => kind === "note");

it("stands at the end, and under the first message that goes to the agent", () => {
  expect(shown([SPOKEN], true).map(({ kind }) => kind)).toEqual(["user", "assistant", "note"]);
  expect(shown([WORKING], true).at(-1)).toMatchObject({ kind: "note", isPending: true });

  const sent = shown([SPOKEN], true, waiting({ id: "held", isHeld: true }, { id: "one" }, { id: "two" }));
  expect(sent.slice(2).map((row) => (row.kind === "user" ? row.text : row.kind))).toEqual([
    "held",
    "one",
    "note",
    "two",
  ]);
  expect(sent[placeOf(sent)]).toMatchObject({ isPending: false });

  const held = shown([SPOKEN], true, waiting({ id: "held", isHeld: true }));
  expect(held.at(-1)).toMatchObject({ kind: "note", isPending: true });
});

it("is the same row once the agent has it, open if it was, and folds away if it is taken back", () => {
  const namesOf = makeNames();
  const named = (rows: ReadonlyArray<Row>) => {
    const names = namesOf(rows, () => true);
    return { ...names, name: names.of.get(rows[placeOf(rows)]?.id ?? "") };
  };
  const pending = named(shown([SPOKEN], true));
  const sent = named(shown([SPOKEN], true, waiting({ id: "one" })));
  const taken = [SPOKEN, turnOf([userAt(3, "one"), NOTE], { ordinal: 2, state: "running" })];
  const done = named(shown(taken, false));
  expect(pending.name).toBeDefined();
  expect([sent.name, done.name]).toEqual([pending.name, pending.name]);
  expect(done.gone).toEqual([]);
  expect(done.stored).toEqual([["pending-instructions", "4"]]);

  const again = named(shown(taken, true));
  expect(again.of.get("4")).toBe(pending.name);
  expect(named(shown(taken, false)).gone.map(({ row }) => row.id)).toEqual(["pending-instructions"]);
});

it("is over with the note that came after it was read, also while the server still says it", () => {
  const read = withSaid(undefined, SAID, 2);
  expect(read && isDelivered(read, [SPOKEN])).toBe(false);
  const taken = turnOf([userAt(3, "go on"), NOTE], { ordinal: 2 });
  expect(read && isDelivered(read, [SPOKEN, taken])).toBe(true);
  expect(withSaid(read, SAID, 4)).toBe(read);
  expect(withSaid(read, undefined, 4)).toBe(read);
  expect(withSaid(read, null, 4)).toBeUndefined();
  const next = withSaid(read, { ...SAID, text: "Use spaces." }, 4);
  expect(next && isDelivered(next, [SPOKEN, taken])).toBe(false);
});

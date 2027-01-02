import type * as Thread from "@loft/domain/Thread";
import type { PendingInstructions } from "@loft/domain/ThreadContext";
import { USUAL_LOOK } from "@loft/domain/ThreadView";
import { expect, it } from "vite-plus/test";

import { itemAt, says, turnOf, userAt } from "#/testing/turns.ts";
import { timelineRows } from "#/timeline/makeTimeline.ts";
import { makeNames } from "#/timeline/names.ts";
import { makePendingNote } from "#/timeline/pendingInstructions.ts";
import type { Row, RowOf } from "#/timeline/row.ts";
import { waitingRows, withPending } from "#/timeline/rows.ts";

const SAID: PendingInstructions = { text: "Use tabs.", cleared: false };
const SPOKEN = turnOf([userAt(1, "hi"), itemAt(2, says("Yes"))]);
const WORKING = turnOf([userAt(1, "hi")], { state: "running" });
const NOTE = itemAt(4, { _tag: "Instructions", text: SAID.text });

const message = (id: string, isHeld?: true): Thread.WaitingMessage => ({
  id,
  at: 5,
  content: { _tag: "User", text: id, sentAs: id },
  ...(isHeld && { isHeld }),
});
const waiting = (...all: ReadonlyArray<Thread.WaitingMessage>) => waitingRows(all, false);

/** The rows of one thread, again and again, as the server says more of it. */
const makeShown = () => {
  const noteOf = makePendingNote();
  return (
    turns: ReadonlyArray<Thread.Turn>,
    said: PendingInstructions | null | undefined,
    sent: ReadonlyArray<RowOf<"user">> = [],
  ): ReadonlyArray<Row> => {
    const running = turns.at(-1)?.state === "running";
    const live: Thread.Live = { partial: null, tools: [] };
    const rows = timelineRows({
      turns,
      live,
      running,
      children: [],
      requests: [],
      look: USUAL_LOOK,
      expanded: new Set(),
    });
    const instructions = noteOf(said, { turns, sent, expanded: false });
    return withPending(rows, { turns, sent, live, running, handover: undefined, instructions });
  };
};
const words = (rows: ReadonlyArray<Row>) => rows.map((row) => (row.kind === "user" ? row.text : row.kind));
const noteIn = (rows: ReadonlyArray<Row>) => rows.find(({ kind }) => kind === "note");

it("stands at the end, and under the message that goes to the agent with it", () => {
  const shown = makeShown();
  expect(words(shown([SPOKEN], SAID))).toEqual(["hi", "assistant", "note"]);
  expect(makeShown()([WORKING], SAID).at(-1)).toMatchObject({ kind: "note", isPending: true });

  const held = shown([SPOKEN], SAID, waiting(message("held", true)));
  expect(held.at(-1)).toMatchObject({ kind: "note", isPending: true });

  const sent = shown([SPOKEN], SAID, waiting(message("held", true), message("one"), message("two")));
  expect(words(sent).slice(2)).toEqual(["held", "one", "note", "two"]);
  expect(noteIn(sent)).toMatchObject({ isPending: false });
});

it("is not under a message that went before it, unless the server says that it is the one", () => {
  const shown = makeShown();
  const first = waiting(message("one"));
  const both = waiting(message("one"), message("two"));
  const before = shown([WORKING], SAID, first);
  expect(words(before).slice(-2)).toEqual(["one", "note"]);
  expect(noteIn(before)).toMatchObject({ isPending: true });
  expect(words(shown([WORKING], SAID, both)).slice(-3)).toEqual(["one", "two", "note"]);
  expect(noteIn(shown([WORKING], { ...SAID, carrier: "two" }, both))).toMatchObject({ isPending: false });

  const told = makeShown()([WORKING], { ...SAID, carrier: "one" }, both);
  expect(words(told).slice(-3)).toEqual(["one", "note", "two"]);
});

it("is the same row once the agent has it, open if it was, and folds away if it is taken back", () => {
  const shown = makeShown();
  const namesOf = makeNames();
  const named = (rows: ReadonlyArray<Row>) => {
    const names = namesOf(rows, () => true);
    return { ...names, name: names.of.get(noteIn(rows)?.id ?? "") };
  };
  const pending = named(shown([SPOKEN], SAID));
  const sent = named(shown([SPOKEN], SAID, waiting(message("one"))));
  const taken = [SPOKEN, turnOf([userAt(3, "one"), NOTE], { ordinal: 2, state: "running" })];
  const done = named(shown(taken, SAID));
  expect(pending.name).toBeDefined();
  expect([sent.name, done.name]).toEqual([pending.name, pending.name]);
  expect(done.gone).toEqual([]);
  expect(done.stored).toEqual([["pending-instructions", "4"]]);

  const again = named(shown(taken, { ...SAID, text: "Use spaces." }));
  expect(again.of.get("4")).toBe(pending.name);
  expect(named(shown(taken, null)).gone.map(({ row }) => row.id)).toEqual(["pending-instructions"]);
});

it("keeps its name when a note of long ago is read", () => {
  const shown = makeShown();
  const namesOf = makeNames();
  const pending = namesOf(shown([SPOKEN], SAID), () => true).of.get("pending-instructions");
  const old = turnOf([userAt(-3, "before"), itemAt(-2, { _tag: "Instructions", text: "Old." })], { ordinal: 0 });
  const names = namesOf(shown([old, SPOKEN], SAID), () => true);
  expect(names.of.get("pending-instructions")).toBe(pending);
  expect(names.stored).toEqual([]);
});

it("is there until the note of it is, whichever the server tells first", () => {
  const taken = [SPOKEN, turnOf([userAt(3, "one"), NOTE], { ordinal: 2, state: "running" })];
  const notes = (rows: ReadonlyArray<Row>) => rows.filter(({ kind }) => kind === "note").map(({ id }) => id);
  const sent = waiting(message("one"));

  const shown = makeShown();
  shown([SPOKEN], SAID);
  shown([SPOKEN], SAID, sent);
  expect(notes(shown([SPOKEN], undefined, sent))).toEqual(["pending-instructions"]);
  expect(notes(shown([SPOKEN], null, sent))).toEqual(["pending-instructions"]);
  expect(notes(shown(taken, null))).toEqual(["4"]);
  expect(notes(shown(taken, null, waiting(message("two"))))).toEqual(["4"]);

  const late = makeShown();
  late([SPOKEN], SAID);
  expect(notes(late(taken, SAID))).toEqual(["4"]);
  expect(notes(late(taken, { ...SAID, text: "Use spaces." }))).toEqual(["4", "pending-instructions"]);

  const putBack = makeShown();
  putBack([SPOKEN], SAID);
  expect(notes(putBack([SPOKEN], null))).toEqual([]);
});

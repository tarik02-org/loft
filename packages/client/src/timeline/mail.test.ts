import { agentName } from "@loft/domain/replies";
import * as Thread from "@loft/domain/Thread";
import { USUAL_LOOK } from "@loft/domain/ThreadView";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import { expect, it } from "vite-plus/test";

import { bash, itemAt, resultAt, says, turnOf, userAt } from "#/testing/turns.ts";
import { anchorOf, openingsFor } from "#/thread/find.ts";
import { makeTimeline, timelineRows } from "#/timeline/makeTimeline.ts";
import type { Row, TimelineInput } from "#/timeline/row.ts";

const PIER = Thread.ThreadId.make("00000000-0000-4000-8000-0000000000a1");
const CRANE = Thread.ThreadId.make("00000000-0000-4000-8000-0000000000b2");
const asks = (position: number, threadId: Thread.ThreadId, text: string, isAwaited = true) =>
  userAt(position, text, { from: "agent", by: { threadId, title: "Pier", isAwaited } });
const to = (id: Thread.ThreadId, words: string) => `<reply to="${agentName(id)}">${words}</reply>`;

const inputOf = (
  turns: ReadonlyArray<Thread.Turn>,
  partial?: string,
  waits: ReadonlyArray<WaitsFor> = [],
): TimelineInput => ({
  turns,
  live: { partial: partial === undefined ? null : says(partial), tools: [] },
  running: partial !== undefined,
  children: [],
  requests: [],
  look: USUAL_LOOK,
  expanded: new Set(),
  waits,
});
const brief = (row: Row) =>
  row.kind === "user"
    ? [
        "asked",
        row.text,
        ...(row.mail === undefined ? [] : [row.mail.state, ...row.mail.answers.map(({ id, text }) => `${id} ${text}`)]),
      ]
    : row.kind === "assistant"
      ? ["said", row.text, ...(row.final ? ["final"] : [])]
      : [row.kind];
const seen = (input: TimelineInput) => timelineRows(input).map(brief);

it("has what was answered to an agent at its question, and nowhere else", () => {
  const turn = turnOf([asks(1, PIER, "Is it lit?"), itemAt(2, says(to(PIER, "It is.")))]);
  expect(seen(inputOf([turn]))).toEqual([["asked", "Is it lit?", "answered", "2:text It is."]]);
});

it("keeps the words for the person apart from those for two agents that asked meanwhile", () => {
  const turn = turnOf([
    userAt(1, "Put the ladder away"),
    itemAt(2, says("I do.", [bash("c")])),
    resultAt(3, "c"),
    asks(4, PIER, "Is it lit?"),
    asks(5, CRANE, "Is it mended?"),
    itemAt(6, says(`The ladder is away.\n\n${to(PIER, "It is.")}\n${to(CRANE, "Not yet.")}`)),
  ]);
  const rows = seen(inputOf([turn]));
  expect(rows).toContainEqual(["asked", "Is it lit?", "answered", "6:told It is."]);
  expect(rows).toContainEqual(["asked", "Is it mended?", "answered", "6:told Not yet."]);
  expect(rows.at(-1)).toEqual(["said", "The ladder is away.", "final"]);
});

it("has the last words for the person still as an answer where another agent was told something after them", () => {
  const turn = turnOf([
    userAt(1, "Put the ladder away"),
    itemAt(2, says("It is away.")),
    asks(3, PIER, "Is it lit?"),
    itemAt(4, says(to(PIER, "It is."))),
  ]);
  expect(seen(inputOf([turn]))).toEqual([
    ["asked", "Put the ladder away"],
    ["said", "It is away.", "final"],
    ["asked", "Is it lit?", "answered", "4:text It is."],
  ]);
});

it("says that there is no answer yet, and has what is written of it at the question, never as a tag", () => {
  const turn = turnOf([asks(1, PIER, "Is it lit?")], { state: "running", endedAt: null });
  const whole = `${to(PIER, "It is.")}\n\nMind the lamp.`;
  const draw = makeTimeline();
  for (let end = 0; end <= whole.length; end += 1) {
    const rows = draw(inputOf([turn], whole.slice(0, end)));
    const [question] = rows.map(brief);
    expect(question?.slice(0, 3)).toEqual(["asked", "Is it lit?", "open"]);
    expect(JSON.stringify(question)).not.toMatch(/<|reply/);
    const words = rows.flatMap((row) => (row.kind === "assistant" ? [row.text] : []));
    expect(words).toEqual(end <= whole.indexOf("Mind") ? [] : [whole.slice(whole.indexOf("Mind"), end).trim()]);
  }
  const rows = draw(inputOf([turn], whole)).map(brief);
  expect(rows[0]?.at(-1)).toBe("live:told It is.");
  expect(rows).toContainEqual(["said", "Mind the lamp."]);
});

it("has no answer yet while the thread waits for something before it, and none if it was stopped within it", () => {
  const turn = turnOf([asks(1, PIER, "Is it lit?"), itemAt(2, says("I look."))]);
  const waits: ReadonlyArray<WaitsFor> = [{ _tag: "Messages", name: "1 message", since: 1500, count: 1 }];
  expect(seen(inputOf([turn], undefined, waits))[0]).toEqual(["asked", "Is it lit?", "open"]);
  expect(seen(inputOf([turn]))[0]).toEqual(["asked", "Is it lit?", undefined]);

  const half = { ...says(to(PIER, "It is.").slice(0, -3)), stopped: true as const };
  const [stopped] = seen(inputOf([turnOf([asks(1, PIER, "Is it lit?"), itemAt(2, half)])]));
  expect(stopped?.[2]).toBeUndefined();
  expect(stopped?.at(-1)).toBe("2:text It is.");
});

it("leaves as it is what was answered without a name, and what answers a question that is not here", () => {
  const old = turnOf([asks(1, PIER, "Is it lit?"), itemAt(2, says("It is."))]);
  expect(seen(inputOf([old]))).toEqual([
    ["asked", "Is it lit?", undefined],
    ["said", "It is.", "final"],
  ]);
  const later = turnOf([itemAt(8, says(to(CRANE, "Not yet.")))]);
  expect(seen(inputOf([later]))[0]?.[1]).toBe(to(CRANE, "Not yet."));
});

it("draws a question anew once it is answered in a later turn", () => {
  const first = turnOf([asks(1, PIER, "Is it lit?"), itemAt(2, says("I look."))]);
  const draw = makeTimeline();
  draw(inputOf([first]));
  const second = turnOf([itemAt(3, { _tag: "Wake", happenings: [] }), itemAt(4, says(to(PIER, "It is.")))]);
  expect(draw(inputOf([first, second])).map(brief)[0]).toEqual(["asked", "Is it lit?", "answered", "4:text It is."]);
});

it("opens the question where something is found in its answer, and no more of the turn", () => {
  const turn = turnOf([
    asks(1, PIER, "Is it lit?"),
    itemAt(2, says("I look.", [bash("c")])),
    resultAt(3, "c"),
    itemAt(4, says(to(PIER, "It is."))),
  ]);
  const input = inputOf([turn]);
  const id = anchorOf(input, { _tag: "Text", position: 4 });
  expect(id).toBe("4:text");
  const openings = openingsFor(input, id ?? "", 4);
  expect(openings.has("1")).toBe(true);
  expect([...openings].filter((name) => name.startsWith("fold:"))).toEqual([]);
});

it("keeps the words for the person of a long answer, of which only what an agent is told is here", () => {
  const long = `${to(PIER, "x".repeat(50))}\n\nMind the lamp.`;
  const item = {
    ...itemAt(2, { ...says(long.slice(0, 40)), toAgents: { names: [agentName(PIER)], isAll: false } }),
    parts: [{ path: "/text", size: long.length }],
  };
  const rows = seen(inputOf([turnOf([asks(1, PIER, "Is it lit?"), item])]));
  expect(rows.at(-1)).toEqual(["said", "…", "final"]);
  expect(rows[0]?.slice(0, 3)).toEqual(["asked", "Is it lit?", "answered"]);
});

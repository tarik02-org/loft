import { USUAL_LOOK } from "@loft/domain/ThreadView";
import type { ThreadView } from "@loft/domain/ThreadView";
import { CallId } from "@loft/domain/CallId";
import { withoutNothing } from "@loft/domain/quietEnd";
import { SILENT_TURNS } from "@loft/domain/testing/silentTurns";
import type { SilentTurn } from "@loft/domain/testing/silentTurns";
import * as Thread from "@loft/domain/Thread";
import { makeItemKind } from "@loft/plugin/ItemKind";
import * as Arr from "effect/Array";
import * as Schema from "effect/Schema";
import { beforeEach, expect, it } from "vite-plus/test";

import { anchorOf, openingsFor } from "#/thread/find.ts";
import { arranged, foldsIn, makeFolds } from "#/timeline/folds.ts";
import type { Part } from "#/timeline/folds.ts";
import { makeTimeline, timelineRows } from "#/timeline/makeTimeline.ts";
import { makeNames } from "#/timeline/names.ts";
import { newsOf, showNewsOf } from "#/timeline/pluginNews.ts";
import type { Row, TimelineInput } from "#/timeline/row.ts";
import { lookWith } from "#/testing/looks.ts";
import { wayToSee } from "#/timeline/wayToSee.ts";
import { bash, itemAt, resultAt, says, turnOf, userAt } from "#/testing/turns.ts";

const PULL = makeItemKind({
  plugin: "coding",
  name: "pull",
  version: 1,
  data: Schema.Struct({ pull: Schema.String, comments: Schema.Int }),
  text: ({ pull, comments }) => `${pull}: ${comments}`,
  news: {
    about: ({ pull }) => pull,
    together: (before, after) => ({ ...after, comments: before.comments + after.comments }),
  },
});
beforeEach(() => {
  showNewsOf([{ kind: PULL.id, news: PULL.news }]);
});

const told = (position: number, pull: string, comments = 1) => itemAt(position, PULL.make({ pull, comments }));
const woken = (position: number) => itemAt(position, { _tag: "Wake", happenings: [] });
const nothing = (position: number) => itemAt(position, withoutNothing(says("<nothing />")));
/** It is woken, looks with one call, and has nothing to tell. What comes after that wakes it the next time. */
const looked = (position: number, ...after: ReadonlyArray<Thread.Item>) =>
  turnOf(
    [
      woken(position),
      itemAt(position + 1, says("", [bash(`c${position}`)])),
      resultAt(position + 2, `c${position}`),
      nothing(position + 3),
      ...after,
    ],
    { endedAt: (position + 3) * 1000 },
  );
const asked = (...after: ReadonlyArray<Thread.Item>) =>
  turnOf([userAt(1, "watch them"), itemAt(2, says("I do")), ...after]);

const inputOf = (turns: ReadonlyArray<Thread.Turn>, ...open: ReadonlyArray<string>): TimelineInput => ({
  turns,
  live: { partial: null, tools: [] },
  running: false,
  children: [],
  requests: [],
  look: USUAL_LOOK,
  expanded: new Set(open),
});
const brief = (row: Row): string => {
  if (row.kind === "news") {
    const items = Arr.filter(
      Arr.map(row.all, (one) => (one.kind === "plugin" ? one.content : undefined)),
      (item) => item !== undefined,
    );
    const all = Arr.isReadonlyArrayNonEmpty(items) ? PULL.news?.together(items).text : undefined;
    return `news of ${all}`;
  }
  return row.kind === "plugin" || row.kind === "told"
    ? `${row.kind} ${row.kind === "told" ? row.of.content.text : row.content.text}`
    : row.kind === "took" || row.kind === "turn-fold"
      ? row.label
      : row.kind === "user" || row.kind === "assistant"
        ? row.text
        : row.kind;
};
const rowsOf = (turns: ReadonlyArray<Thread.Turn>, ...open: ReadonlyArray<string>) =>
  timelineRows(inputOf(turns, ...open)).map(brief);

const rowsWith = (view: Partial<ThreadView>, turns: ReadonlyArray<Thread.Turn>, ...open: ReadonlyArray<string>) =>
  timelineRows({ ...inputOf(turns, ...open), look: lookWith(view) }).map(brief);

it("has what woke the agent as the row of a turn that nobody is told of, and what it did behind that", () => {
  const turns = [asked(told(3, "a")), looked(4)];
  expect(rowsOf(turns)).toEqual(["watch them", "I do", "news of a: 1"]);
  expect(rowsOf(turns, "3")).toEqual(["watch them", "I do", "news of a: 1", "told a: 1", "work"]);
  expect(rowsWith({ line: "above" }, turns, "3")).toEqual([
    "watch them",
    "I do",
    "news of a: 1",
    "told a: 1",
    "Worked for 3s",
    "work",
  ]);
});

it("has nothing to open where the agent did nothing", () => {
  const turns = [asked(told(3, "a")), turnOf([woken(4), nothing(5)])];
  expect(rowsOf(turns)).toEqual(["watch them", "I do", "plugin a: 1"]);
});

it("counts the news of one thing together over turns that follow each other, each thing where it came first", () => {
  const turns = [
    asked(told(3, "a"), told(4, "b")),
    looked(5, told(9, "a", 2)),
    looked(10, told(14, "b", 2)),
    looked(15),
  ];
  expect(rowsOf(turns).slice(2)).toEqual(["news of a: 3", "news of b: 3"]);
  // Turn by turn: what came, and what was done about it. Of what came together that is with the last one.
  expect(rowsOf(turns, "3").slice(2)).toEqual(["news of a: 3", "told a: 1", "told a: 2", "work", "news of b: 3"]);
  expect(rowsOf(turns, "4").slice(3)).toEqual(["news of b: 3", "told b: 1", "work", "told b: 2", "work"]);
  expect(rowsWith({ line: "above" }, turns, "4").slice(3)).toEqual([
    "news of b: 3",
    "told b: 1",
    "Worked for 3s",
    "work",
    "told b: 2",
    "Worked for 3s",
    "work",
  ]);
});

it("ends with a turn that has something to tell, and begins anew after it", () => {
  const news = turnOf([woken(8), itemAt(9, says("It is merged")), told(10, "a")]);
  const turns = [asked(told(3, "a")), looked(4, told(7.5, "a")), news, looked(11)];
  expect(rowsOf(turns)).toEqual(["watch them", "I do", "news of a: 1", "plugin a: 1", "It is merged", "news of a: 1"]);
});

it("leaves what wakes the agent now below, until it has ended with nothing", () => {
  const before = [asked(told(3, "a")), looked(4, told(8, "a", 2))];
  expect(rowsOf(before).slice(2)).toEqual(["news of a: 1", "plugin a: 2"]);
  const works = turnOf([woken(9)], { state: "running", endedAt: null });
  const rows = timelineRows({ ...inputOf([...before, works]), running: true }).map(brief);
  expect(rows.slice(2)).toEqual(["news of a: 1", "plugin a: 2", "working", "thinking"]);
});

it("shows a lone call directly unless the turn has a line of its own, and never says that there was nothing", () => {
  const byPerson = turnOf([userAt(1, "any news?"), itemAt(2, says("", [bash("c")])), resultAt(3, "c"), nothing(4)]);
  expect(rowsOf([byPerson])).toEqual(["any news?", "work"]);
  expect(rowsWith({ line: "above" }, [byPerson])).toEqual(["any news?", "Worked for 3s"]);
  const empty = turnOf([userAt(1, "any news?"), nothing(2)]);
  expect(timelineRows(inputOf([empty])).find((row) => row.kind === "turn-fold")?.place).toBe("hidden");
  expect(rowsWith({ line: "above" }, [empty])).toEqual(["any news?", "Worked for 1s"]);
  expect(rowsOf([looked(1)])).toEqual(["work"]);
  expect(rowsWith({ line: "above" }, [looked(1)])).toEqual(["Worked for 3s"]);
  const failed = turnOf([woken(4), itemAt(5, { ...says(""), error: "No room" })], { state: "failed" });
  expect(rowsOf([asked(told(3, "a")), failed])).toEqual(["watch them", "I do", "plugin a: 1", "error"]);
});

it("opens a cached quiet turn with the current folds when its wake-up leaves the loaded history", () => {
  const turn = looked(4);
  const draw = makeTimeline();
  const news = draw(inputOf([asked(told(3, "a")), turn])).at(-1);
  expect(news).toMatchObject({ kind: "news", holds: ["3", "c4"] });

  const open = inputOf([turn], "fold:4:end");
  expect(draw(open)).toEqual(timelineRows(open));
  expect(draw(inputOf([turn])).map(({ id }) => id)).toEqual(["c4"]);
});

it("stands apart where nobody knows what an item is about", () => {
  showNewsOf([]);
  expect(newsOf(PULL.make({ pull: "a", comments: 1 }))).toBeUndefined();
  const turns = [asked(told(3, "a")), looked(4, told(8, "a")), looked(9)];
  expect(rowsOf(turns).slice(2)).toEqual(["news of a: 1", "news of a: 1"]);
});

it("takes the place of what stood there by itself, which does not fold away", () => {
  const [names, folds] = [makeNames(), makeFolds()];
  const see = (turns: ReadonlyArray<Thread.Turn>, running: boolean) => {
    const rows = timelineRows({ ...inputOf(turns), running });
    return { names: names(rows, () => true).of, parts: folds(rows) };
  };
  const works = turnOf([woken(4)], { state: "running", endedAt: null });
  const before = see([asked(told(3, "a")), works], true);
  const after = see([asked(told(3, "a")), looked(4)], false);
  expect(after.names.get("news:3")).toBe(before.names.get("3"));
  expect(after.parts.flatMap((part) => (part.kind === "fold" ? (part.leaving ?? []) : []))).toEqual([]);
});

it("leads to what is behind news, also from another turn", () => {
  const turns = [asked(told(3, "a")), looked(4, told(8, "a")), looked(9)];
  const place = { _tag: "Call", position: 10, callId: bash("c9").callId } as const;
  const input = inputOf(turns);
  const id = anchorOf(input, place) ?? "";
  const open = openingsFor(input, id, 10);
  expect(timelineRows({ ...input, expanded: open }).map((row) => row.id)).toContain("c9");
});

/** The rows that are drawn, with those that fold away in brackets. */
const drawn = (parts: ReadonlyArray<Part>): string =>
  parts
    .flatMap((part) =>
      part.kind === "row"
        ? [brief(part.row)]
        : [...part.parts, ...(part.leaving ?? [])].length === 0
          ? []
          : [`[${drawn([...part.parts, ...(part.leaving ?? [])])}]`],
    )
    .join(" | ");

it("has what the agent did in a place within the news, and folds there what stood below until it ended", () => {
  const before = [asked(told(3, "a"), told(4, "b")), looked(5, told(9, "a", 2))];
  const works = turnOf([woken(10), itemAt(11, says("", [bash("c10")])), resultAt(12, "c10")], {
    state: "running",
    endedAt: null,
  });
  const rows = makeTimeline();
  const folds = makeFolds();
  folds(rows({ ...inputOf([...before, works]), running: true }));
  const after = folds(rows(inputOf([...before, looked(10)])));
  expect(drawn(after)).toBe("watch them | I do | news of a: 3 | news of b: 1 | [plugin a: 2]");
  const open = arranged(foldsIn(timelineRows(inputOf([...before, looked(10)], "4"))));
  expect(open.flatMap((part) => (part.kind === "fold" && part.parts.length > 0 ? [part.isWithin] : []))).toEqual([
    true,
  ]);
});

/** The turns of `silentTurns.ts`, as the server makes them. */
const silentTurns = (all: ReadonlyArray<SilentTurn> = SILENT_TURNS): ReadonlyArray<Thread.Turn> => {
  let position = 0;
  return all.map((contents) => turnOf(contents.map((content) => itemAt((position += 1), content))));
};
it("leaves nothing of a turn that only a silence began, and in which the agent had nothing to tell", () => {
  expect(rowsOf(silentTurns())).toEqual([
    "serve it",
    "Worked for 3s",
    "It runs",
    "and now?",
    "It still runs",
    "note",
    "The server has ended",
  ]);
  const open = rowsOf(silentTurns(), "fold:5:end", "fold:9:end");
  expect(open).toEqual(rowsOf(silentTurns()));
});

/** One in which a silence woke the agent, that made this call then. */
const wokenBySilence = (call: Thread.ToolCall, ...said: ReadonlyArray<Thread.Item>) => {
  const [first, silent] = silentTurns();
  const [outcome] = silent?.items ?? [];
  const all = outcome === undefined ? [] : [itemAt(5, outcome.content), itemAt(6, says("", [call]))];
  return [...(first === undefined ? [] : [first]), turnOf([...all, resultAt(7, call.callId), ...said])];
};
const leftCall = (what: string): Thread.ToolCall => ({
  callId: CallId.make("own"),
  name: "left_call",
  arguments: { call: "call-1", do: what },
});
/** What stands there of the turn before: the command goes on, and so has its row. */
const BEFORE = ["serve it", "Worked for 3s", "work", "It runs"];
const quietAfter = (call: Thread.ToolCall) => rowsOf(wokenBySilence(call, nothing(8)));
it("leaves nothing where it muted the call or looked at it, and a line where it did more", () => {
  expect([quietAfter(leftCall("mute")), quietAfter(leftCall("look"))]).toEqual([BEFORE, BEFORE]);
  const withLine = [...BEFORE, "work"];
  const turns = wokenBySilence(bash("own"), nothing(8));
  const view = { line: "hidden", "shows.commands": false } as const;
  const hidden = (...open: string[]) => rowsWith(view, turns, ...open).slice(BEFORE.length);
  expect(hidden()).toEqual(["2 hidden"]);
  expect(hidden("unfolded:5")).toEqual(["2 hidden", "note", "work"]);
  expect([quietAfter(leftCall("stop")), quietAfter(bash("own"))]).toEqual([withLine, withLine]);
  expect(rowsOf(wokenBySilence(leftCall("stop"), nothing(8)), "own")).toEqual([...BEFORE, "note", "work"]);
});

it("shows a silence of which the agent had something to tell", () => {
  const rows = rowsOf(wokenBySilence(bash("own"), itemAt(8, says("It waits for a password")))).slice(BEFORE.length);
  expect(rows).toEqual(expect.arrayContaining(["note", "It waits for a password"]));
});

const review = (position: number) =>
  itemAt(position, {
    _tag: "Report",
    threadId: Thread.ThreadId.make("review"),
    title: "Review #297 against master",
    state: "done",
    text: "All clear",
  });
const commands = (ids: string[], end: Thread.Item) => {
  const calls = ids.map((id) => bash(id));
  const results = ids.map((id, i) => resultAt(3 + i, id));
  return turnOf([userAt(1), itemAt(2, says("", calls)), ...results, end]);
};

it("joins calls over an empty wake, but leaves the report and the next step apart", () => {
  const calls = ["a", "b", "c", "d", "e"];
  const first = commands(calls, nothing(8));
  const stop = turnOf([
    woken(9),
    itemAt(10, says("", [leftCall("stop")])),
    resultAt(11, "own", { name: "left_call" }),
    nothing(12),
  ]);
  const report = turnOf([review(13), nothing(14)]);
  const turns = [first, stop, report, looked(15)];

  const draw = makeTimeline();
  const input = inputOf(turns);
  expect(draw(input).map(brief)).toEqual(["go", "6 steps · 1 stopped", "report", "work"]);
  const ids = ["1", ...calls, "own", "13", "c15"];
  expect(
    timelineRows({ ...input, look: lookWith({ line: "hidden", isTogether: false }) }).map((row) => row.id),
  ).toEqual(ids);

  const expanded = openingsFor(input, "own", 10);
  const open = draw({ ...input, expanded });
  expect(open.filter((row) => row.kind !== "turn-fold").map((row) => row.id)).toEqual(ids);
  expect(open).toEqual(timelineRows({ ...input, expanded }));
});

it("keeps a report outside the work folded under an answer", () => {
  const answer = itemAt(4, says("Ready."));
  const turn = turnOf([review(1), itemAt(2, says("", [bash("a")])), resultAt(3, "a"), answer]);
  const direct = turnOf([review(1), answer]);
  expect(rowsWith({ line: "below" }, [direct])).toEqual(["Worked for 3s", "report", "Ready."]);
  const visible = (folds: boolean) => rowsWith({ line: "hidden", folds }, [turn]);
  expect(visible(true)).toEqual(["Worked for 3s", "report", "Ready."]);
  expect(visible(false)).toEqual(["Worked for 3s", "report", "work", "Ready."]);
});

it("does not put a failed or hidden call behind the compact line", () => {
  const turn = turnOf([
    userAt(1),
    itemAt(2, says("", [bash("a"), bash("b"), bash("c")])),
    resultAt(3, "a"),
    resultAt(4, "b", { isError: true }),
    resultAt(5, "c"),
    nothing(6),
  ]);
  expect(rowsOf([turn])).toEqual(["go", "work", "work", "work"]);
  const view = { line: "hidden", "shows.commands": false } as const;
  expect(rowsWith(view, [turn])).toEqual(["go", "3 hidden"]);
  expect(rowsWith(view, [turn], "unfolded:1")).toEqual(["go", "3 hidden", "work", "work", "work"]);
});

it("previews the steps switch even when neither turn has two steps on its own", () => {
  const older = commands(["a", "b"], itemAt(5, says("Ready.")));
  const input = inputOf([older, looked(6), looked(10)]);
  const way = wayToSee(input, { ...input.look.view, isTogether: false }, new Set(), [10]);
  expect(way?.outOf.get("c10")).toBe("group:c6:toggle");
});

it("keeps open output when another step arrives", () => {
  const turns = [looked(1), looked(5)];
  expect(rowsOf(turns, "c1")).toEqual(["2 steps", "work", "work"]);
  const [header] = timelineRows(inputOf(turns, "group:c1", "c1"));
  expect(header).toMatchObject({ toggles: ["group:c1", "group:c1:shut"] });
});

it("keeps agent mail between the steps it separates", () => {
  const mail = userAt(5, "Use the eastern channel.", {
    from: "agent",
    by: { threadId: Thread.ThreadId.make("tides"), title: "Tide tables", isAwaited: false },
  });
  const turns = [looked(1), turnOf([mail, nothing(6)]), looked(7)];
  expect(rowsOf(turns)).toEqual(["work", "Use the eastern channel.", "Worked for 1s", "work"]);
});

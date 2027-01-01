import { CallId } from "@loft/domain/CallId";
import type * as Thread from "@loft/domain/Thread";
import type { ThreadView } from "@loft/domain/ThreadView";
import type * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { EACH, lookWith } from "@loft/client/testing/looks";
import { bash, itemAt, resultAt, says, turnOf, userAt } from "@loft/client/testing/turns";
import { timelineRows } from "@loft/client/timeline/makeTimeline";
import type { Row } from "@loft/client/timeline/row";
import * as RowId from "@loft/client/timeline/rowId";
import { changedKeys, idsAbout, isAmong } from "@loft/client/timeline/rowsAbout";
import { showCallsOf } from "@loft/client/timeline/pluginCalls";
import { PluginId } from "@loft/domain/Plugin";

const call = (callId: string, name: string, given: Schema.JsonObject): Thread.ToolCall => ({
  callId: CallId.make(callId),
  name,
  arguments: given,
});
const NOTHING_LIVE: Thread.Live = { partial: null, tools: [] };

/** Rows by their kind and what they stand for: a `*` is behind those that are open without a press. */
const brief = (row: Row): string =>
  row.kind === "work"
    ? `${row.work.id}${row.isOpen === true ? "*" : ""}`
    : row.kind === "work-toggle"
      ? `[${row.holds.join(" ")}]`
      : row.kind === "work-live"
        ? `now ${row.work.id}`
        : row.kind === "assistant"
          ? row.text
          : row.kind === "changed"
            ? row.files.map(({ path, added, removed }) => `${path} +${added} -${removed}`).join(", ")
            : row.kind;

const worked = turnOf([
  userAt(1),
  itemAt(2, says("First the log.", [bash("log", "cat a.log"), bash("tests", "pnpm test")], "Where is it?")),
  resultAt(3, "log"),
  resultAt(4, "tests"),
  itemAt(
    5,
    says("", [
      call("seen", "read", { path: "a.png" }),
      call("edited", "edit", { path: "src/a.ts", edits: [{ oldText: "one\ntwo", newText: "one\n2\nthree" }] }),
      call("made", "write", { path: "src/b.ts", content: "one\ntwo\n" }),
    ]),
  ),
  resultAt(6, "seen"),
  resultAt(7, "edited"),
  resultAt(8, "made"),
  itemAt(9, says("Done.")),
]);
interface Options {
  readonly partial?: Thread.Live["partial"];
  readonly open?: ReadonlyArray<string>;
  readonly turn?: Thread.Turn;
  readonly running?: boolean;
}
const rowsWith = (
  view: Partial<ThreadView>,
  { open = [], turn = worked, running = false, partial = null }: Options = {},
): ReadonlyArray<Row> =>
  timelineRows({
    turns: [running ? { ...turn, state: "running", endedAt: null } : turn],
    live: { ...NOTHING_LIVE, partial },
    running,
    children: [],
    requests: [],
    look: lookWith(view),
    expanded: new Set(open),
  });
/** Without the message of the person and the line of the turn. */
const seen = (view: Partial<ThreadView>, options?: Options) =>
  rowsWith(view, options)
    .filter(({ kind }) => kind !== "user" && kind !== "turn-fold" && kind !== "working")
    .map(brief);
const NO_FILES = { hasFiles: false } as const;

it("has behind the line of an open turn only what nobody wants to see", () => {
  const view = { ...EACH, ...NO_FILES, "content.pictures": "never" } as const;
  expect(seen(view)).toEqual(["2:thought", "First the log.", "log", "tests", "seen", "edited", "made", "Done."]);
  const calm = { ...view, "shows.commands": false, "shows.thinking": false } as const;
  expect(seen(calm)).toEqual(["First the log.", "seen", "edited", "made", "Done."]);
  const line = rowsWith(calm).find((row) => row.kind === "turn-fold");
  // It says how many there are, which shows them, and the line itself folds all of it.
  expect(line?.rest).toMatchObject({ holds: ["2:thought", "log", "tests"], expanded: false });
  expect(seen(calm, { open: [line?.rest?.toggles ?? ""] })).toEqual(seen(view));
  expect(seen(calm, { open: line?.toggles ?? [] })).toEqual(["Done."]);
});

it("goes by the kind before the group: one of them stays, or is folded", () => {
  const view = { ...EACH, ...NO_FILES, "content.pictures": "never", "shows.reads": false } as const;
  expect(seen({ ...view, "shows.commands": false, "only.test": "shown" })).toContain("tests");
  expect(seen({ ...view, "shows.commands": false, "only.test": "shown" })).not.toContain("log");
  expect(seen({ ...view, "only.test": "folded" })).not.toContain("tests");
});

it("keeps in sight what is always to be seen, once the turn is folded", () => {
  expect(seen(NO_FILES)).toEqual(["Done."]);
  expect(seen({ ...NO_FILES, "only.test": "shown" })).toEqual(["tests", "Done."]);
  expect(seen({ ...NO_FILES, "content.pictures": "always" })).toEqual(["seen*", "Done."]);
  expect(seen({ ...NO_FILES, "content.words": "always" })).toEqual(["First the log.", "Done."]);
  // Without its group it is not there.
  expect(seen({ ...NO_FILES, "content.pictures": "always", "shows.pictures": false })).toEqual(["Done."]);
});

it("opens what a step has in it for as long as its turn goes on", () => {
  const turn = { ...worked, items: worked.items.slice(0, 8) };
  const running = seen({ "content.pictures": "turn" }, { turn, running: true });
  expect(running.slice(0, 4)).toEqual(["2:thought", "First the log.", "[log tests]", "seen*"]);
  expect(seen({ "content.pictures": "turn", ...NO_FILES }, { open: [RowId.fold(1)] })).toEqual([
    "2:thought",
    "First the log.",
    "[log tests seen edited made]",
    "Done.",
  ]);
});

it("lists what the turn has edited under its answer, each file once", () => {
  expect(seen({})).toEqual(["Done.", "src/a.ts +2 -1, src/b.ts +2 -0"]);
  const again = itemAt(9, says("", [call("again", "write", { path: "src/b.ts", content: "three" })]));
  const turn = turnOf([...worked.items.slice(0, 8), again, resultAt(10, "again"), itemAt(11, says("Done."))]);
  expect(seen({}, { turn })).toEqual(["Done.", "src/a.ts +2 -1, src/b.ts +1 -0"]);
});

it("keeps the line of a stopped turn for what nobody wants to see of it", () => {
  const stopped = turnOf(worked.items.slice(0, 8), { state: "stopped" });
  const kindsOf = (view: Partial<ThreadView>) => rowsWith(view, { turn: stopped }).map(({ kind }) => kind);
  expect(kindsOf({})).toContain("interrupted");
  expect(kindsOf({})).not.toContain("turn-fold");
  expect(kindsOf({ "shows.commands": false })).toContain("turn-fold");
  expect(seen({ ...NO_FILES, "shows.commands": false }, { turn: stopped })).not.toContain("tests");
});

it("does not say what somebody thinks who wants to see no thoughts", () => {
  const thinks = turnOf([userAt(1), itemAt(2, says("", [bash("log")])), resultAt(3, "log")]);
  const rows = timelineRows({
    turns: [{ ...thinks, state: "running", endedAt: null }],
    live: { partial: says("", [], "It is the index."), tools: [] },
    running: true,
    children: [],
    requests: [],
    look: lookWith({ "shows.thinking": false }),
    expanded: new Set(),
  });
  expect(JSON.stringify(rows)).not.toContain("It is the index.");
  expect(rows.at(-1)?.kind).toBe("work-live");
});

it("knows what calls of plugins are for by what these say of them", () => {
  const turn = turnOf([
    userAt(1),
    itemAt(2, says("", [call("read", "forge__read", {}), call("merged", "forge__merge", {}), bash("log")])),
    resultAt(3, "read"),
    resultAt(4, "merged"),
    resultAt(5, "log"),
    itemAt(6, says("Done.")),
  ]);
  const look = { icon: "wrench", kind: "online", kinds: { forge__merge: "pull" }, together: () => "" } as const;
  showCallsOf([
    { plugin: PluginId.make("forge"), thing: { ...look, labels: { forge__read: () => "", forge__merge: () => "" } } },
  ]);
  expect(seen({}, { turn })).toEqual(["merged", "Done."]);
  showCallsOf([]);
  expect(seen({}, { turn })).toEqual(["Done."]);
});

it("marks the rows that a changed value is about, also where they are behind another one", () => {
  const { view } = lookWith({});
  expect(changedKeys(view, { ...view, "shows.edits": false, line: "below" })).toEqual(["shows.edits", "line"]);
  const ids = idsAbout([worked], ["shows.edits"], view);
  expect([...ids]).toEqual(["edited", "made"]);
  const marked = (rows: ReadonlyArray<Row>) => rows.filter((row) => isAmong(row, ids)).map(({ kind }) => kind);
  expect(marked(rowsWith({}))).toEqual(["turn-fold"]);
  expect(marked(rowsWith(EACH))).toEqual(["work", "work"]);
  expect([...idsAbout([worked], ["only.test", "content.words"], view)]).toEqual(["tests", "2:text"]);
});

it("marks as one line only steps that would be: not one by itself, nor what always has its own", () => {
  const turn = turnOf([
    userAt(1),
    itemAt(2, says("", [bash("alone")])),
    resultAt(3, "alone"),
    itemAt(4, says("Now both.", [bash("one"), bash("two"), call("edit", "write", { path: "a.ts", content: "a" })])),
    resultAt(5, "one"),
    resultAt(6, "two"),
    resultAt(7, "edit"),
    itemAt(8, says("Done.")),
  ]);
  const about = (view: Partial<ThreadView>) => [...idsAbout([turn], ["isTogether"], lookWith(view).view)];
  expect(about({})).toEqual(["one", "two", "edit"]);
  expect(about({ "content.edits": "always" })).toEqual(["one", "two"]);
  expect(about({ "shows.commands": false })).toEqual([]);
});

it.each([true, false])("opens only the latest step until the next one or the end (together: %s)", (isTogether) => {
  const view = {
    isTogether,
    folds: false,
    "content.commands": "active",
    "content.pictures": "active",
    "content.edits": "active",
    "content.thinking": "active",
  } as const;
  const opened = (end: number, partial: Thread.Live["partial"] = null, running = true) =>
    rowsWith(view, { turn: turnOf(worked.items.slice(0, end)), running, partial }).flatMap((row) =>
      row.kind === "work" && row.isOpen ? [row.id] : [],
    );
  expect(opened(1, says("", [], "Checking"))).toEqual([RowId.LIVE_THOUGHT]);
  expect(opened(2)).toEqual(["tests"]);
  expect(opened(4)).toEqual(["tests"]);
  expect(opened(4, says("", [], "Next"))).toEqual([RowId.LIVE_THOUGHT]);
  expect(opened(4, says("Next up", [], "Next"))).toEqual([]);
  expect(opened(8)).toEqual(["made"]);
  expect(opened(8, null, false)).toEqual([]);
});

it("folds earlier words behind the line without hiding the answer or losing the words", () => {
  const view = { "content.words": "active" } as const;
  const turn = turnOf(worked.items.slice(0, 4));
  expect(seen(view, { turn, running: true, partial: says("", [], "Checking") })).not.toContain("First the log.");
  expect(seen(view, { running: true })).not.toContain("First the log.");
  expect(seen(view, { running: true })).toContain("Done.");
  expect(seen(view, { running: true, open: [RowId.whole(1)] })).toContain("First the log.");
});

it("prefers the snapshot over calls by relative or absolute name, and keeps edits elsewhere", () => {
  const turn = turnOf(
    [
      userAt(1),
      itemAt(
        2,
        says("", [
          call("relative", "write", { path: "./src/a.ts", content: "partial" }),
          call("absolute", "write", { at: "boat", path: "/work/src/a.ts", content: "partial" }),
          call("other", "edit", { at: "pier", path: "src/a.ts", oldText: "old", newText: "new" }),
          call("restored", "write", { path: "undone.ts", content: "later removed" }),
          call("failed", "write", { path: "never.ts", content: "never" }),
        ]),
      ),
      resultAt(3, "relative"),
      resultAt(4, "absolute"),
      resultAt(5, "other"),
      resultAt(6, "failed", { isError: true }),
      resultAt(7, "restored"),
      itemAt(8, says("Done.")),
    ],
    {
      compared: [{ path: "/work", isMain: true, environment: "boat", isPrimary: true }],
      files: [
        { path: "src/a.ts", added: 6, removed: 2, text: "", isTooLong: true },
        { path: "from-bash.ts", added: 4, removed: 0, text: "", isTooLong: true },
      ],
    },
  );
  expect(seen({}, { turn })).toEqual(["Done.", "src/a.ts +6 -2, from-bash.ts +4 -0, src/a.ts +1 -1"]);
  expect(seen(NO_FILES, { turn })).toEqual(["Done."]);
});

it("keeps changes beside the interrupted marker when the latest turn stopped", () => {
  const turn = turnOf([userAt(1), itemAt(2, says("", [bash("run")])), resultAt(3, "run")], {
    state: "stopped",
    files: [{ path: "from-bash.ts", added: 1, removed: 0, text: "", isTooLong: true }],
  });
  expect(seen({}, { turn })).toEqual(["run", "from-bash.ts +1 -0", "interrupted"]);
  expect(seen(NO_FILES, { turn })).toEqual(["run", "interrupted"]);
});

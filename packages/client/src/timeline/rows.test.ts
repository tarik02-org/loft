import { AttachmentId } from "@loft/domain/Attachment";
import { CallId } from "@loft/domain/CallId";
import { ModelId } from "@loft/domain/Model";
import { ProjectId } from "@loft/domain/Project";
import { PluginId } from "@loft/domain/Plugin";
import { withoutNothing } from "@loft/domain/quietEnd";
import { RequestId } from "@loft/domain/Request";
import type { Request } from "@loft/domain/Request";
import * as Thread from "@loft/domain/Thread";
import { USUAL_LOOK } from "@loft/domain/ThreadView";
import { expect, it, onTestFinished } from "vite-plus/test";

import { lookWith } from "#/testing/looks.ts";
import { bash, itemAt, resultAt, says, turnOf, userAt } from "#/testing/turns.ts";
import { arranged, foldsIn } from "#/timeline/folds.ts";
import { makeTimeline, timelineRows } from "#/timeline/makeTimeline.ts";
import { showCallsOf } from "#/timeline/pluginCalls.ts";
import type { Row, TimelineInput } from "#/timeline/row.ts";
import { withoutAdjacentOutcomes } from "#/timeline/rows.ts";

const NOTHING_LIVE: Thread.Live = { partial: null, tools: [] };
const CHILD = Thread.ThreadId.make("child");
const PARENT = Thread.ThreadId.make("parent");

const subagent = (callId: string, state: Thread.ThreadState): Thread.Thread => ({
  id: CHILD,
  projectId: ProjectId.make("workspace"),
  title: "Lint worker",
  model: ModelId.make("m"),
  state,
  parent: { threadId: PARENT, callId: CallId.make(callId) },
  forkedFrom: null,
  startedBy: null,
  closedAt: null,
  engine: null,
  effort: null,
  unread: false,
  createdAt: 0,
  updatedAt: 0,
});

const delegateCall = (callId: string): Thread.ToolCall => ({
  callId: CallId.make(callId),
  name: "delegate",
  arguments: { title: "Lint worker", task: "Check lint" },
});

const scriptCall = (callId: string, comment: string): Thread.ToolCall => ({
  callId: CallId.make(callId),
  name: "codemode",
  arguments: { code: `// ${comment}\nreturn 1;` },
});

const describedBash = (callId: string, command: string, description: string): Thread.ToolCall => ({
  callId: CallId.make(callId),
  name: "bash",
  arguments: { command, description },
});

const leftResult = (position: number, callId: string, name = "bash") =>
  itemAt(position, {
    _tag: "ToolResult",
    callId: CallId.make(callId),
    name,
    text: "goes on",
    isError: false,
    left: "goesOn",
  });

const outcome = (
  position: number,
  callId: string,
  state: Thread.OutcomeItem["state"],
  extra: Partial<Omit<Thread.OutcomeItem, "_tag" | "callId" | "state">> = {},
) =>
  itemAt(position, {
    _tag: "Outcome",
    callId: CallId.make(callId),
    call: `call-${position}`,
    name: "bash",
    state,
    text: "output",
    ...extra,
  });

type Options = Partial<Omit<TimelineInput, "turns">>;

const inputOf = (turns: ReadonlyArray<Thread.Turn>, options: Options = {}): TimelineInput => ({
  turns,
  live: NOTHING_LIVE,
  running: false,
  children: [],
  requests: [],
  look: USUAL_LOOK,
  expanded: new Set(),
  ...options,
});

const notes = (callId: string, title: string): Thread.ToolCall => ({
  callId: CallId.make(callId),
  name: "notes_add",
  arguments: { title },
});

/** The steps that are in sight, and together those that one line stands for. */
const standing = (turn: Thread.Turn, options: Options = {}) =>
  timelineRows(inputOf([turn], options)).flatMap((row) =>
    row.kind === "work" ? [row.id] : row.kind === "work-toggle" ? [row.holds.join(" ")] : [],
  );

const drawnRows = (rows: ReadonlyArray<Row>): ReadonlyArray<Row> =>
  arranged(foldsIn(rows)).flatMap((part) => (part.kind === "row" ? [part.row] : []));

it("uses a compact fold label without Worked-for on turns without an assistant reply when hidden", () => {
  const turn = turnOf(
    [
      userAt(1, "check ci"),
      itemAt(2, says("", [bash("r1", "cat a.log"), bash("r2", "cat b.log")])),
      resultAt(3, "r1"),
      resultAt(4, "r2"),
      itemAt(5, says("", [delegateCall("d1")])),
    ],
    { endedAt: 315_000 },
  );

  const hidden = timelineRows(inputOf([turn], { children: [subagent("d1", "running")] }));
  const fold = hidden.find((row) => row.kind === "turn-fold");
  expect(fold).toMatchObject({
    place: "above",
    label: "2 steps · 1 active agent",
    activeAgents: 0,
    holds: ["r1", "r2"],
  });
  expect(fold?.label).not.toContain("Worked for");

  const expandedHidden = timelineRows(
    inputOf([turn], { children: [subagent("d1", "running")], expanded: new Set(["fold:1:end"]) }),
  );
  expect(expandedHidden.find((row) => row.kind === "turn-fold")).toMatchObject({
    place: "above",
    label: "2 steps",
    activeAgents: 0,
  });

  const above = timelineRows(
    inputOf([turn], { children: [subagent("d1", "running")], look: lookWith({ line: "above" }) }),
  );
  expect(above.find((row) => row.kind === "turn-fold")).toMatchObject({
    place: "above",
    label: "Worked for 5m 14s",
    activeAgents: 1,
  });
});

it("builds the active-agent-only compact label directly and falls back to Work when expanded", () => {
  const onlyAgent = turnOf([userAt(1, "delegate"), itemAt(2, says("", [delegateCall("d1")]))], { endedAt: 120_000 });
  const rows = timelineRows(inputOf([onlyAgent], { children: [subagent("d1", "running")] }));
  expect(rows.find((row) => row.kind === "turn-fold")).toMatchObject({
    place: "above",
    label: "1 active agent",
    activeAgents: 0,
    holds: [],
  });

  const thoughtAndAgent = turnOf([userAt(1, "delegate"), itemAt(2, says("", [delegateCall("d1")], "Planning"))], {
    endedAt: 120_000,
  });
  const collapsed = timelineRows(inputOf([thoughtAndAgent], { children: [subagent("d1", "running")] }));
  expect(collapsed.find((row) => row.kind === "turn-fold")).toMatchObject({
    place: "above",
    label: "1 active agent",
    activeAgents: 0,
    holds: ["2:thought"],
  });
  const expanded = timelineRows(
    inputOf([thoughtAndAgent], { children: [subagent("d1", "running")], expanded: new Set(["fold:1:end"]) }),
  );
  expect(expanded.find((row) => row.kind === "turn-fold")).toMatchObject({
    place: "above",
    label: "Work",
    activeAgents: 0,
  });
});

it("shows a thought by itself instead of folding it behind Work", () => {
  const thoughtOnly = turnOf([userAt(1, "think"), itemAt(2, says("", [], "Checking logs"))]);
  expect(timelineRows(inputOf([thoughtOnly])).map(({ id }) => id)).toEqual(["1", "2:thought"]);
});

it("hides the turn-fold completely when line is hidden and there are no folded steps, active agents, or stop", () => {
  const quietEmpty = turnOf([userAt(1, "any news?"), itemAt(2, withoutNothing(says("<nothing />")))]);
  const quietRows = timelineRows(inputOf([quietEmpty]));
  expect(quietRows.find((row) => row.kind === "turn-fold")?.place).toBe("hidden");
  expect(drawnRows(quietRows).map(({ kind }) => kind)).toEqual(["user"]);

  const immediateCalls = turnOf([
    userAt(1, "check types"),
    itemAt(2, says("", [describedBash("c1", "pnpm typecheck", "Check workspace types")])),
    leftResult(3, "c1"),
    outcome(4, "c1", "done"),
  ]);
  const rows = timelineRows(inputOf([immediateCalls]));
  expect(rows.some((row) => row.kind === "turn-fold" && row.place !== "hidden")).toBe(false);
  expect(drawnRows(rows).map(({ kind }) => kind)).toEqual(["user", "work"]);
});

it("shows compact Stopped label without Worked-for on stopped turns without an answer when hidden", () => {
  const stoppedNoSteps = turnOf([userAt(1, "go")], { state: "stopped", endedAt: 7_000 });
  const next = turnOf([userAt(2, "again"), itemAt(3, says("Ok"))]);
  const rows = timelineRows(inputOf([stoppedNoSteps, next]));
  expect(rows.find((row) => row.kind === "turn-fold")).toMatchObject({
    place: "above",
    label: "Stopped",
  });
});

it("suppresses adjacent outcome rows right after their own bash and codemode calls", () => {
  const turn = turnOf([
    userAt(1, "check types"),
    itemAt(2, says("", [describedBash("c1", "pnpm check:types", "Move refresh to typed CI and check types")])),
    leftResult(3, "c1"),
    outcome(4, "c1", "failed"),
    itemAt(5, says("", [describedBash("c2", "pnpm typecheck", "Expose typed pin errors and recheck workspace types")])),
    leftResult(6, "c2"),
    outcome(7, "c2", "done"),
    itemAt(8, says("", [scriptCall("s1", "Collect workspace metrics")])),
    leftResult(9, "s1", "codemode"),
    outcome(10, "s1", "stopped", { name: "codemode" }),
  ]);

  const input = inputOf([turn]);
  const rows = timelineRows(input);
  const cached = makeTimeline()(input);

  for (const list of [rows, cached]) {
    expect(list.filter((row) => row.kind === "note")).toEqual([]);
    const works = list.flatMap((row) => (row.kind === "work" ? [[row.id, row.work.status]] : []));
    expect(works).toEqual([
      ["c1", "failed"],
      ["c2", "done"],
      ["s1", "stopped"],
    ]);
  }
});

it("shows the state only for the latest of two scripts with the same compact label", () => {
  const command = "python - <<'PY'\nprint('sample')\nPY\npnpm test";
  const turn = turnOf([
    userAt(1, "check"),
    itemAt(2, says("", [bash("c1", command)])),
    leftResult(3, "c1"),
    itemAt(4, says("", [bash("c2", command.replace("sample", "other"))])),
    leftResult(5, "c2"),
    outcome(6, "c1", "done"),
    itemAt(7, says("Started in background.")),
    outcome(8, "c2", "failed"),
  ]);
  const rows = timelineRows(inputOf([turn]));
  expect(rows.flatMap((row) => (row.kind === "note" ? [row.label] : []))).toEqual(["Failed · python … · pnpm test"]);
});

it("keeps outcome rows when another row or message stands between the call and its outcome", () => {
  const withInterveningMessage = turnOf([
    userAt(1, "run suite"),
    itemAt(2, says("", [describedBash("c1", "pnpm test", "Run integration suite")])),
    leftResult(3, "c1"),
    itemAt(4, says("Started in background.")),
    outcome(5, "c1", "done"),
  ]);
  const rows = timelineRows(inputOf([withInterveningMessage]));
  expect(rows.flatMap((row) => (row.kind === "note" ? [row.label] : []))).toEqual(["Done · Run integration suite"]);

  const withInterveningCall = turnOf([
    userAt(1, "run two"),
    itemAt(2, says("", [bash("c1", "pnpm test"), bash("c2", "pnpm lint")])),
    leftResult(3, "c1"),
    leftResult(4, "c2"),
    outcome(5, "c1", "done"),
    outcome(6, "c2", "done"),
  ]);
  const twoRows = timelineRows(inputOf([withInterveningCall], { look: lookWith({ isTogether: false }) }));
  expect(twoRows.flatMap((row) => (row.kind === "note" ? [row.label] : []))).toEqual([
    "Done · pnpm test",
    "Done · pnpm lint",
  ]);
});

it("suppresses cross-turn adjacent outcome when hidden turn-fold separates them, but keeps it after a visible bar", () => {
  const first = turnOf([
    userAt(1, "run types"),
    itemAt(2, says("", [describedBash("c1", "pnpm typecheck", "Check types")])),
    leftResult(3, "c1"),
  ]);
  const second = turnOf([outcome(4, "c1", "done"), itemAt(5, says("All green."))], { ordinal: 2 });
  const secondWithWork = turnOf(
    [
      outcome(4, "c1", "done"),
      itemAt(5, says("", [bash("c2", "ls")])),
      resultAt(6, "c2"),
      itemAt(7, says("All green.")),
    ],
    { ordinal: 2 },
  );

  // Hidden line + unfolded first turn: work(c1) is directly above Turn 2's hidden turn-fold + Outcome(c1).
  const hidden = timelineRows(inputOf([first, second], { look: lookWith({ folds: false, line: "hidden" }) }));
  expect(hidden.filter((row) => row.kind === "note")).toEqual([]);

  // Visible line above Turn 2 (when Turn 2 has its own work header): bar stands between work(c1) and Outcome(c1).
  const above = timelineRows(inputOf([first, secondWithWork], { look: lookWith({ folds: false, line: "above" }) }));
  expect(above.flatMap((row) => (row.kind === "note" ? [row.label] : []))).toEqual(["Done · Check types"]);

  // Visible line below Turn 1: Turn 1's below bar stands between work(c1) and Turn 2's header + Outcome(c1).
  const below = timelineRows(inputOf([first, secondWithWork], { look: lookWith({ folds: false, line: "below" }) }));
  expect(below.flatMap((row) => (row.kind === "note" ? [row.label] : []))).toEqual(["Done · Check types"]);
});

it("keeps outcome when call is inside a collapsed work-toggle and suppresses it once expanded at the tail", () => {
  const turn = turnOf([
    userAt(1, "check"),
    itemAt(2, says("", [bash("a", "ls"), describedBash("c1", "pnpm test", "Run tests")])),
    resultAt(3, "a"),
    leftResult(4, "c1"),
    outcome(5, "c1", "done"),
  ]);

  const collapsed = timelineRows(inputOf([turn], { expanded: new Set(["fold:1:end"]) }));
  expect(collapsed.flatMap((row) => (row.kind === "note" ? [row.label] : []))).toEqual(["Done · Run tests"]);

  const expanded = timelineRows(inputOf([turn], { expanded: new Set(["fold:1:end", "group:a"]) }));
  expect(expanded.filter((row) => row.kind === "note")).toEqual([]);
});

it("never suppresses silent, elsewhere, person-answered, or access-answered outcomes and keeps outcome attachments", () => {
  const file = { id: AttachmentId.make("report.txt"), name: "report.txt", mimeType: "text/plain", size: 12 };
  const turn = turnOf([
    userAt(1, "run"),
    itemAt(2, says("", [bash("c1", "pnpm dev")])),
    leftResult(3, "c1"),
    outcome(4, "c1", "silent"),
    itemAt(5, says("", [bash("c2", "pnpm build")])),
    leftResult(6, "c2"),
    outcome(7, "c2", "elsewhere"),
    itemAt(8, says("", [bash("c3", "pnpm ask")])),
    leftResult(9, "c3"),
    outcome(10, "c3", "done", { byPerson: ["yes"] }),
    itemAt(11, says("", [bash("c4", "pnpm ask-access")])),
    leftResult(12, "c4"),
    outcome(13, "c4", "done", { byAccess: "Alice" }),
    itemAt(14, says("", [bash("c5", "pnpm report")])),
    leftResult(15, "c5"),
    outcome(16, "c5", "done", { attachments: [file] }),
  ]);

  const rows = timelineRows(inputOf([turn], { look: lookWith({ folds: false, isTogether: false }) }));
  expect(rows.flatMap((row) => (row.kind === "note" ? [row.label] : []))).toEqual([
    "Silent for long · pnpm dev",
    "In the first thread · pnpm build",
    "You answered",
    "Alice answered",
  ]);
  expect(rows.filter((row) => row.kind === "files")).toHaveLength(1);
});

it("keeps an adjacent outcome when the preceding call row does not match its final status", () => {
  const workRow: Row = {
    kind: "work",
    id: "c1",
    work: {
      id: "c1",
      at: 1000,
      status: "running",
      content: {
        _tag: "Call",
        call: bash("c1", "pnpm test"),
        result: undefined,
        output: "",
        calls: [],
      },
    },
  };
  const outcomeRow: Row = {
    kind: "note",
    id: "2",
    at: 2000,
    label: "Done · pnpm test",
    text: undefined,
    item: { ...outcome(2, "c1", "done"), parts: [] },
    expanded: false,
  };
  expect(withoutAdjacentOutcomes([workRow, outcomeRow])).toEqual([workRow, outcomeRow]);
});

it("keeps an outcome when an approver decision renders under the command row", () => {
  const byApprover: Request = {
    id: RequestId.make("req-1"),
    threadId: PARENT,
    callId: CallId.make("c1"),
    ask: { _tag: "Approval", action: { kind: "tool.call", target: "bash", detail: "" } },
    answer: { _tag: "Approved", approver: { name: "Approver", reason: "safe" } },
    createdAt: 0,
  };

  const standalone = turnOf([
    userAt(1, "run"),
    itemAt(2, says("", [describedBash("c1", "pnpm test", "Run tests")])),
    leftResult(3, "c1"),
    outcome(4, "c1", "done"),
  ]);
  const standaloneRows = timelineRows(inputOf([standalone], { requests: [byApprover] }));
  expect(standaloneRows.flatMap((row) => (row.kind === "note" ? [row.label] : []))).toEqual(["Done · Run tests"]);

  const grouped = turnOf([
    userAt(1, "run"),
    itemAt(2, says("", [bash("a", "ls"), describedBash("c1", "pnpm test", "Run tests")])),
    resultAt(3, "a"),
    leftResult(4, "c1"),
    outcome(5, "c1", "done"),
  ]);
  const groupedRows = timelineRows(
    inputOf([grouped], { requests: [byApprover], expanded: new Set(["fold:1:end", "group:a"]) }),
  );
  expect(groupedRows.flatMap((row) => (row.kind === "note" ? [row.label] : []))).toEqual(["Done · Run tests"]);
});

it("keeps delivered instructions notes pinned outside turn folds", () => {
  const updated = turnOf([
    userAt(1, "go"),
    itemAt(2, { _tag: "Instructions", text: "## Instructions: project App\n\nUse spaces." }),
    itemAt(3, says("Done.", [bash("c1", "ls")])),
    resultAt(4, "c1"),
    itemAt(5, says("All set.")),
  ]);
  const updatedRows = timelineRows(inputOf([updated]));
  const note = updatedRows.find((row) => row.kind === "note");
  expect(note).toMatchObject({
    kind: "note",
    label: "Instructions updated",
    text: "## Instructions: project App\n\nUse spaces.",
    expanded: false,
  });

  const cleared = turnOf([
    userAt(1, "go"),
    itemAt(2, { _tag: "Instructions", text: "No custom instructions any more.", cleared: true }),
    itemAt(3, says("Understood.")),
  ]);
  const clearedRows = timelineRows(inputOf([cleared]));
  expect(clearedRows.find((row) => row.kind === "note")).toMatchObject({
    kind: "note",
    label: "Instructions cleared",
    text: "No custom instructions any more.",
    expanded: false,
  });
});

it("has a call stand by itself whose plugin says so, once it is done, whatever is folded around it", () => {
  showCallsOf([
    {
      plugin: PluginId.make("notes"),
      thing: {
        icon: "book",
        kind: "knowledge",
        together: () => "Used its notes",
        byItself: { notes_add: ({ arguments: { title } }) => title === "Ebb" },
        labels: { notes_add: () => "Wrote it down" },
      },
    },
  ]);
  onTestFinished(() => showCallsOf([]));

  const worked = [
    userAt(1, "when is low water?"),
    itemAt(
      2,
      says("", [bash("r1", "ls"), notes("n1", "Ebb"), notes("n2", "Tide"), bash("r2", "ls"), bash("r3", "ls")]),
    ),
    resultAt(3, "r1"),
  ];
  const results = [resultAt(4, "n1"), resultAt(5, "n2"), resultAt(6, "r2"), resultAt(7, "r3")];
  const done = turnOf([...worked, ...results, itemAt(8, says("At six"))]);

  expect(standing(done)).toEqual(["n1"]);
  expect(standing(done, { expanded: new Set(["fold:1:end"]) })).toEqual(["r1", "n1", "n2 r2 r3"]);
  // Also for somebody who has turned off all that is of its kind.
  expect(standing(done, { look: lookWith({ "only.knowledge": "folded" }) })).toEqual(["n1"]);

  const running = turnOf([...worked, ...results.slice(0, 3)], { state: "running", endedAt: null });
  expect(standing(running, { running: true })).toEqual(["r1", "n1"]);
  const before = turnOf(worked, { state: "running", endedAt: null });
  expect(standing(before, { running: true })).not.toContain("n1");
});

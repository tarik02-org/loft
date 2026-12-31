import { NOTHING, withoutNothing } from "@loft/domain/quietEnd";
import { PluginId } from "@loft/domain/Plugin";
import { CallId } from "@loft/domain/CallId";
import type * as Thread from "@loft/domain/Thread";
import { APART, GROUPS, LOOKS, WITH_CONTENT } from "@loft/domain/ThreadView";
import type { CallKind, Look, ThreadView } from "@loft/domain/ThreadView";
import type { CallLooks } from "@loft/plugin/client/Calls";
import * as Equal from "effect/Equal";
import { afterAll, beforeAll, expect, it } from "vite-plus/test";

import { lookWith } from "@loft/client/testing/looks";
import { itemAt, resultAt, says, turnOf, userAt } from "@loft/client/testing/turns";
import { timelineRows } from "@loft/client/timeline/makeTimeline";
import { showCallsOf } from "@loft/client/timeline/pluginCalls";
import type { Row, TimelineInput } from "@loft/client/timeline/row";
import * as RowId from "@loft/client/timeline/rowId";
import { wayToSee } from "@loft/client/timeline/wayToSee";

// Two calls of each kind there is, in a turn with thoughts, words on the way and an edited file.
const kinds: ReadonlyArray<CallKind> = [...APART, "command", "edit"];
const looks: CallLooks = {
  icon: "wrench",
  kind: "loft",
  kinds: Object.fromEntries(kinds.map((kind) => [`all__${kind}`, kind])),
  together: (count) => `Did ${count}`,
  labels: Object.fromEntries(kinds.map((kind) => [`all__${kind}`, () => kind])),
};
beforeAll(() => {
  showCallsOf([{ plugin: PluginId.make("all"), thing: looks }]);
});
afterAll(() => {
  showCallsOf([]);
});
const call = (callId: string, name: string, given = {}): Thread.ToolCall => ({
  callId: CallId.make(callId),
  name,
  arguments: given,
});
function busyTurn(first: number): Thread.Turn {
  let position = first;
  const next = () => (position += 1);
  const calls = kinds.flatMap((kind) => [1, 2].map((one) => call(`${first} ${kind} ${one}`, `all__${kind}`)));
  const wrote = call(`${first} wrote`, "write", { path: "a.ts", content: "one" });
  const turn = turnOf([
    userAt(first),
    itemAt(next(), says("First I look around.", calls, "Where is it?")),
    ...calls.map(({ callId }) => resultAt(next(), callId)),
    itemAt(next(), says("Then I write.", [wrote], "It is clear now.")),
    resultAt(next(), wrote.callId),
    itemAt(next(), says("Done.")),
  ]);
  return { ...turn, usage: { "example/model": { input: 900, output: 90, cacheRead: 0, cacheWrite: 0, cost: 0.1 } } };
}
const simple = turnOf([userAt(1), itemAt(2, says("Yes."))]);
const [busy, last] = [busyTurn(10), turnOf([userAt(200), itemAt(201, says("You are welcome."))])];

const inputOf = (view: ThreadView, names: ReadonlySet<string>, turns = [simple, busy, last]): TimelineInput => ({
  turns,
  live: { partial: null, tools: [] },
  running: false,
  children: [],
  requests: [],
  look: { ...lookWith({}), view },
  expanded: names,
});
/** What a person sees of rows that is not only a number. */
const drawn = (rows: ReadonlyArray<Row>) =>
  rows
    .filter((row) => !((row.kind === "turn-fold" || row.kind === "working") && row.place === "hidden"))
    .map((row) => [
      row.kind === "work-group" ? row.works.map(({ id }) => id) : row.id,
      row.kind === "turn-fold" ? row.place : undefined,
      row.kind === "work-toggle" ? row.summary : undefined,
      row.kind === "work" ? row.isOpen : undefined,
      row.kind === "assistant" && [row.work !== undefined, row.spent !== undefined],
    ]);

type Change = Partial<ThreadView>;
/** Each other value that each switch has. */
const changesOf = (view: ThreadView): ReadonlyArray<Change> => {
  const others = <Value>(key: string, values: ReadonlyArray<Value>, now: Value) =>
    values.filter((value) => value !== now).map((value): Change => ({ [key]: value }));
  return [
    ...GROUPS.flatMap((group) => others(`shows.${group}`, [true, false], view[`shows.${group}`])),
    ...WITH_CONTENT.flatMap((group) =>
      others(`content.${group}`, ["never", "active", "turn", "always"], view[`content.${group}`]).filter(
        // Words have no content but themselves, and what is not in sight has none that could be seen.
        (change) => view[`shows.${group}`] && change["content.words"] !== "never",
      ),
    ),
    ...APART.flatMap((kind) => others(`only.${kind}`, ["group", "shown", "folded"], view[`only.${kind}`])),
    ...(["isTogether", "folds", "hasFiles", "hasPrice"] as const).map((key): Change => ({ [key]: !view[key] })),
    ...others("line", ["above", "below", "hidden"], view.line),
  ];
};
const NOBODY: ReadonlySet<string> = new Set();

/** What is folded already can't be folded more, and what is always open is in sight anyway. */
const UNSEEN: Readonly<Record<Look, ReadonlyArray<Change>>> = {
  calm: [...APART.map((kind): Change => ({ [`only.${kind}`]: "folded" })), { folds: false }],
  normal: [],
  full: [{ "only.picture": "shown" }, { "only.page": "shown" }, { "only.craft": "shown" }],
};
it.each(Object.keys(LOOKS) as ReadonlyArray<Look>)("shows what each switch does, from %s", (look) => {
  const before = LOOKS[look];
  const unseen = changesOf(before).filter((change) => {
    const after = { ...before, ...change };
    const way = wayToSee(inputOf(before, NOBODY), after, NOBODY, [last.first]);
    if (way === undefined) {
      return true;
    }
    const now = way.now;
    const rowsBy = (view: ThreadView, names: ReadonlySet<string>) => {
      const input = inputOf(view, names);
      return drawn(timelineRows({ ...input, look: { ...input.look, now } }));
    };
    // It is so on the page too, and not only for who looks for a way.
    return Equal.equals(rowsBy(after, way.after), rowsBy(before, way.before));
  });
  expect(unseen).toEqual(UNSEEN[look]);
});

const wayFrom = (change: Change, names: ReadonlySet<string> = NOBODY, view: Change = {}) => {
  const before = { ...LOOKS.normal, ...view };
  return wayToSee(inputOf(before, names), { ...before, ...change }, names, [last.first]);
};
const fold = RowId.fold(busy.first);

const isOpen = (names: ReadonlySet<string> | undefined) => [...(names ?? [])].some((name) => name.startsWith("group:"));

it("opens the nearest turn that has some of it, with the steps, and leaves that open", () => {
  const way = wayFrom({ "shows.commands": false });
  expect(way).toMatchObject({ turn: busy.first, now: undefined });
  expect([...(way?.before ?? [])]).toContain(fold);
  expect([...(way?.after ?? [])]).toContain(fold);
  expect([isOpen(way?.before), isOpen(way?.after)]).toEqual([true, true]);
});

const listed = (ids: ReadonlySet<string> | undefined) => [...(ids ?? [])];

it("says what goes and what comes, and next to what: the same things as the change is turned back", () => {
  const off = wayFrom({ "only.git": "folded" });
  const git = [1, 2].map((one) => `${busy.first} git ${one}`);
  // The line of the turn is not among them, though it counts them now.
  expect([listed(off?.goes), listed(off?.comes)]).toEqual([git, []]);
  const on = wayFrom({ "only.git": "group" }, off?.after, { "only.git": "folded" });
  expect([listed(on?.goes), listed(on?.comes)]).toEqual([[], git]);
  expect(listed(on?.beside)).toHaveLength(1);
});

it("takes one in sight before one that is nearer to the end", () => {
  const [other, end] = [busyTurn(300), turnOf([userAt(400), itemAt(401, says("Good night."))])];
  const way = (inSight: number) =>
    wayToSee(inputOf(LOOKS.normal, NOBODY, [busy, other, end]), { ...LOOKS.normal, "shows.edits": false }, NOBODY, [
      inSight,
    ])?.turn;
  expect([way(busy.first), way(end.first)]).toEqual([busy.first, other.first]);
});

it("stays with the turn that goes on, if any of it is in sight", () => {
  const goesOn: Thread.Turn = { ...busyTurn(300), state: "running", endedAt: null };
  const way = (inSight: ReadonlyArray<number>) =>
    wayToSee(
      { ...inputOf(LOOKS.normal, NOBODY, [busy, goesOn]), running: true },
      { ...LOOKS.normal, "shows.edits": false },
      NOBODY,
      inSight,
    )?.turn;
  expect([way([busy.first, goesOn.first]), way([busy.first])]).toEqual([goesOn.first, busy.first]);
});

it("shows what is only there during the turn as if the turn went on, and folds what is about folded ones", () => {
  expect(wayFrom({ "content.commands": "turn" })).toMatchObject({ now: { turn: busy.first } });
  const opened = new Set([fold]);
  // Open, there is no difference between words that stay and those that go.
  const words = wayFrom({ "content.words": "always" }, opened);
  expect([words?.before.has(fold), words?.now]).toEqual([false, undefined]);
});

/** What a person sees of the turn before a change and after it. */
const seenBy = (change: Change, names: ReadonlySet<string> = NOBODY, view: Change = {}) => {
  const [before, way] = [{ ...LOOKS.normal, ...view }, wayFrom(change, names, view)];
  const now = way?.now;
  const rowsBy = (one: ThreadView, open: ReadonlySet<string> = NOBODY, turn?: typeof now) => {
    const input = inputOf(one, open, [busy]);
    return timelineRows({ ...input, look: { ...input.look, now: turn } });
  };
  const after = { ...before, ...change };
  return {
    way,
    before: rowsBy(before, way?.before, now),
    after: rowsBy(after, way?.after, now),
    rest: rowsBy(after, way?.after),
  };
};
const git = `${busy.first} git 1`;
/** How a step is there: in a line of several, by itself, with what is in it, or not at all. */
const howIs = (rows: ReadonlyArray<Row>, id: string) => {
  const own = rows.find((row) => row.kind === "work" && row.id === id);
  return own !== undefined
    ? own.kind === "work" && own.isOpen === true
      ? "open"
      : "alone"
    : rows.some((row) => row.kind === "work-group" && row.works.some((work) => work.id === id))
      ? "in a line"
      : undefined;
};
const isFolded = (rows: ReadonlyArray<Row>) => rows.some((row) => row.kind === "turn-fold" && !row.expanded);

it("shows steps one by one and then as one line, and that is shut also where somebody has opened it", () => {
  const opened = wayFrom({ "shows.commands": false })?.before ?? NOBODY;
  expect(isOpen(opened)).toBe(true);
  const apart = seenBy({ isTogether: false }, opened);
  expect([howIs(apart.before, git), howIs(apart.after, git)]).toEqual([undefined, "alone"]);
  const line = apart.before.find((row) => row.kind === "work-toggle");
  expect([line?.expanded, apart.way?.goes.has(line?.id ?? ""), apart.way?.comes.has(git)]).toEqual([false, true, true]);
  expect(apart.way?.outOf.get(git)).toBe(line?.id);
  const together = seenBy({ isTogether: true }, opened, { isTogether: false });
  expect([howIs(together.before, git), howIs(together.after, git)]).toEqual(["alone", undefined]);
  expect(together.way?.into.get(git)).toBe(line?.id);
});

it("has a step there before what is in it unfolds, and once that is folded again", () => {
  const always = seenBy({ "content.commands": "always" });
  expect([howIs(always.before, git), howIs(always.after, git)]).toEqual(["in a line", "open"]);
  const never = seenBy({ "content.commands": "never" }, NOBODY, { "content.commands": "always" });
  expect([howIs(never.before, git), howIs(never.after, git)]).toEqual(["open", "in a line"]);
  const turn = seenBy({ "content.commands": "turn" });
  expect([turn.before, turn.after, turn.rest].map((rows) => howIs(rows, git))).toEqual([
    "in a line",
    "open",
    "in a line",
  ]);
  expect([turn.way?.rest?.goes.has(git), turn.way?.rest?.comes.has(git)]).toEqual([true, true]);
  // Without it nothing changes any more once the turn is over.
  const off = seenBy({ "content.commands": "never" }, NOBODY, { "content.commands": "turn" });
  expect([off.way?.now?.turn, off.way?.rest]).toEqual([busy.first, undefined]);
});

it("shows that something is always in sight where nothing else is, also in a turn that is open", () => {
  const shown = seenBy({ "only.git": "shown" }, new Set([fold]));
  expect([isFolded(shown.before), isFolded(shown.after)]).toEqual([true, true]);
  expect([howIs(shown.before, git), howIs(shown.after, git)]).toEqual([undefined, "alone"]);
  const folded = seenBy({ "only.git": "folded" });
  expect([isFolded(folded.before), isFolded(folded.after)]).toEqual([false, false]);
});

it("holds the line of a turn while its work goes behind it or comes from there", () => {
  const folds = seenBy({ folds: true }, NOBODY, { folds: false });
  expect([isFolded(folds.before), isFolded(folds.after)]).toEqual([false, true]);
  expect([listed(folds.way?.goes), listed(folds.way?.comes)]).toEqual([[fold], [fold]]);
  // Its two places are near each other only in a folded turn.
  const line = seenBy({ line: "below" }, new Set([fold]));
  expect([isFolded(line.before), isFolded(line.after)]).toEqual([true, true]);
});

it("has all turns as a look has them, whatever was opened before", () => {
  const way = wayFrom(LOOKS.full, new Set([fold, "table"]));
  expect(way === undefined ? undefined : [...way.after]).toEqual(["table"]);
  const folds = wayFrom({ folds: true }, new Set([fold]), { folds: false });
  expect(folds?.after.has(fold)).toBe(false);
  // One that is open by hand looks already as it will, so it is folded first.
  const [before, opened] = [LOOKS.normal, new Set([fold])];
  const shut = wayToSee(inputOf(before, opened, [busy]), { ...before, folds: false }, opened, [busy.first]);
  expect([shut?.before.has(fold), shut?.after.has(fold)]).toEqual([false, false]);
});

it("finds nothing where there is none of it", () => {
  const input = inputOf(LOOKS.normal, NOBODY, [simple, last]);
  expect(wayToSee(input, { ...LOOKS.normal, "shows.commands": false }, NOBODY, [last.first])).toBeUndefined();
});

it("finds what woke the agent, which stands in no turn that has something to tell", () => {
  const woken = turnOf([itemAt(20, { _tag: "Wake", happenings: [] }), itemAt(21, withoutNothing(says(NOTHING)))]);
  const news = itemAt(4, {
    _tag: "Plugin",
    plugin: PluginId.make("coding"),
    kind: "notice",
    version: 1,
    data: {},
    text: "Checks passed",
  } as never);
  const turns = [turnOf([userAt(1), itemAt(2, says("Yes.")), news]), woken, last];
  const way = wayToSee(inputOf(LOOKS.normal, NOBODY, turns), { ...LOOKS.normal, hasEvents: false }, NOBODY, []);
  expect(way === undefined ? undefined : [...way.ids]).toEqual(["4"]);
});

const opened = (rows: ReadonlyArray<Row>) => rows.flatMap((row) => (row.kind === "work" && row.isOpen ? [row.id] : []));

it("previews one active command and folds it again when the example ends", () => {
  const { way, after, rest } = seenBy({ "content.commands": "active" }, NOBODY, { "content.pictures": "active" });
  expect(opened(after)).toEqual([`${busy.first} command 2`]);
  expect(way?.rest?.goes.has(`${busy.first} command 2`)).toBe(true);
  expect(opened(rest)).toEqual([]);
});

it("uses a visible command even if the last one is folded", () => {
  const visible = { "shows.commands": false, "only.git": "shown" } as const;
  const way = wayFrom({ "content.commands": "active" }, NOBODY, visible);
  expect(way?.now?.step).toBe(`${busy.first} git 2`);
});

it("previews active words during work without hiding them in an unfolded finished turn", () => {
  const { way, after, rest } = seenBy({ "content.words": "active" });
  expect(way?.now?.turn).toBe(busy.first);
  expect(after.some((row) => row.kind === "assistant" && row.text === "First I look around.")).toBe(false);
  expect(rest.some((row) => row.kind === "assistant" && row.text === "First I look around.")).toBe(true);
});

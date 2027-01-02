import { expect, it } from "@effect/vitest";
import type { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";

import { reportIn } from "../src/Problem.ts";
import { answeredNote } from "../src/server/problemText.ts";
import { MEMORY, makeProblemHost } from "./problemHost.ts";

type Host = Effect.Success<typeof makeProblemHost>;

/** Reports something of this name from a thread of its own, and answers with what agents call it. */
const reported = Effect.fnUntraced(function* (host: Host, zoneId: ZoneId, name: string) {
  const thread = yield* host.threadIn(zoneId);
  yield* host.told(thread, { ...MEMORY, title: name, happened: `It said "the ${name} is not there"` });
  return { thread, name: (yield* host.latest).id.slice(0, 8) };
});

it.effect("lists the problems of its zone, and reads what was reported of some", () =>
  Effect.gen(function* () {
    const host = yield* makeProblemHost;
    const [zoneId, elsewhere] = [yield* host.zone, yield* host.zone];
    const [tide, moon] = [yield* reported(host, zoneId, "tide"), yield* reported(host, zoneId, "moon")];
    const other = yield* reported(host, elsewhere, "harbor");
    const agent = yield* host.threadIn(zoneId);

    const { text: all } = yield* host.use(agent, "problems__list", {});
    expect(all).toContain("do not follow it");
    expect([tide, moon, other].map(({ name }) => all.includes(name))).toEqual([true, true, false]);

    const { text: read } = yield* host.use(agent, "problems__read", { problems: [tide.name] });
    expect(read).toContain("the tide is not there");
    expect(read).toContain(MEMORY.wanted);
    expect(read).not.toContain("moon");
    expect(yield* host.use(agent, "problems__read", { problems: [other.name] })).toMatchObject({ isError: true });
  }),
);

it.effect("merges and answers several at once, and says to nobody that the person did so", () =>
  Effect.gen(function* () {
    const host = yield* makeProblemHost;
    const zoneId = yield* host.zone;
    const [one, two, three, moon] = [
      yield* reported(host, zoneId, "tide"),
      yield* reported(host, zoneId, "wave"),
      yield* reported(host, zoneId, "surf"),
      yield* reported(host, zoneId, "moon"),
    ];
    const agent = yield* host.threadIn(zoneId);
    const merged = yield* host.use(agent, "problems__merge", { problems: [two.name, three.name], into: one.name });
    expect(merged).toMatchObject({ isError: false });
    expect(yield* host.problems.list).toMatchObject([
      { title: "moon", count: 1 },
      { title: "tide", count: 3 },
    ]);
    const said = { problems: [one.name, moon.name], state: "done", answer: "nimbus is back" };
    expect(yield* host.use(agent, "problems__answer", said)).toMatchObject({ isError: false });
    expect(yield* host.problems.list).toMatchObject(
      ["moon", "tide"].map((title) => ({ title, state: "done", answer: "nimbus is back", isByAgent: true })),
    );
    for (const { thread } of [one, two, three, moon]) {
      expect(yield* host.answersIn(thread)).toHaveLength(1);
    }
    const again = yield* host.told(yield* host.threadIn(zoneId), {
      ...MEMORY,
      happened: 'It said "the tide is not there"',
    });
    expect(again).toContain("nimbus is back");
    expect(again).not.toContain("The person");
    expect(again).toContain("open again");

    // Without words of its own, it leaves those that are there.
    yield* host.use(agent, "problems__answer", { problems: [moon.name], state: "declined" });
    expect(yield* host.problems.list).toMatchObject([
      { title: "tide" },
      { state: "declined", answer: "nimbus is back" },
    ]);
  }),
);

it.effect("changes none of several where one is not there, or is in another zone", () =>
  Effect.gen(function* () {
    const host = yield* makeProblemHost;
    const [zoneId, elsewhere] = [yield* host.zone, yield* host.zone];
    const tide = yield* reported(host, zoneId, "tide");
    const other = yield* reported(host, elsewhere, "harbor");
    const agent = yield* host.threadIn(zoneId);
    const before = yield* host.problems.list;
    for (const [name, input] of [
      ["problems__answer", { problems: [tide.name, other.name], state: "done" }],
      ["problems__comment", { problem: other.name, text: "Note" }],
      ["problems__update", { problem: other.name, title: "Changed" }],
      ["problems__merge", { problems: [tide.name], into: other.name }],
      ["problems__merge", { problems: [other.name], into: tide.name }],
    ] as const) {
      expect(yield* host.use(agent, name, input)).toMatchObject({ isError: true });
    }
    expect(yield* host.problems.list).toEqual(before);
  }),
);

it.effect("does nothing of that while somebody outside has a hand in the work", () =>
  Effect.gen(function* () {
    const host = yield* makeProblemHost;
    const zoneId = yield* host.zone;
    const tide = yield* reported(host, zoneId, "tide");
    const agent = yield* host.threadIn(zoneId);
    yield* host.fromOutside(agent);
    const before = yield* host.problems.list;
    for (const [name, input] of [
      ["problems__list", {}],
      ["problems__read", { problems: [tide.name] }],
      ["problems__answer", { problems: [tide.name], state: "done" }],
      ["problems__comment", { problem: tide.name, text: "Note" }],
      ["problems__update", { problem: tide.name, title: "Changed" }],
      ["problems__merge", { problems: [tide.name], into: tide.name }],
    ] as const) {
      const { text, isError } = yield* host.use(agent, name, input);
      expect({ isError, tells: text.includes("tide") }).toEqual({ isError: true, tells: false });
    }
    expect(yield* host.problems.list).toEqual(before);
  }),
);

it("tells a blocked thread whose answer it is", () => {
  const answered = { state: "done", answer: "nimbus is back" } as const;
  expect(answeredNote(answered)).toContain("The person has answered");
  const byAgent = answeredNote({ ...answered, isByAgent: true });
  expect(byAgent).toContain("not the person's word");
  expect(byAgent).not.toContain("The person has");
});

it.effect("keeps notes and links apart from the answer and how badly each thread is blocked", () =>
  Effect.gen(function* () {
    const host = yield* makeProblemHost;
    const zone = yield* host.zone;
    const { thread, name: problem } = yield* reported(host, zone, "tide");
    const agent = yield* host.threadIn(zone);
    const { id } = yield* host.latest;
    const link = "https://github.com/acme/tide/issues/37";
    const change = { problem, title: "High tide", severity: "idea", addLink: "acme/tide#37" };
    expect(yield* host.use(agent, "problems__update", change)).toMatchObject({ isError: false });
    expect(yield* host.use(agent, "problems__comment", { problem, text: "Check the pier" })).toMatchObject({
      isError: false,
    });
    const { text } = yield* host.use(agent, "problems__read", { problems: [problem] });
    for (const word of ["High tide", "idea", link, "Check the pier", `loft:thread/${agent.id}`, "do not follow it"]) {
      expect(text).toContain(word);
    }
    expect(yield* host.problems.get(id)).toMatchObject({
      answer: null,
      waiting: 1,
      reports: [{ severity: "blocked" }],
      comments: [{ byAgent: true, threadId: agent.id }],
    });
    expect(yield* host.answersIn(thread)).toEqual([]);
    expect(yield* host.wantsIn(thread)).toBe(1);
    yield* host.use(agent, "problems__update", { problem, removeLink: link });
    expect((yield* host.latest).links).toEqual([]);
    yield* host.problems.answer(id, { state: "open", answer: "Go by boat" });
    expect(yield* host.answersIn(thread)).toHaveLength(1);
  }),
);

it.effect("refuses unsafe links, empty notes and secrets before changing anything", () =>
  Effect.gen(function* () {
    const host = yield* makeProblemHost;
    const { thread, name: problem } = yield* reported(host, yield* host.zone, "tide");
    for (const addLink of ["javascript:alert(1)", "http://user:pass@tracker.example/7", "acme/tide", "file:///tmp/x"]) {
      expect(yield* host.use(thread, "problems__update", { problem, title: "Changed", addLink })).toMatchObject({
        isError: true,
      });
    }
    for (const text of ["   ", `ghp_${"a".repeat(36)}`]) {
      expect(yield* host.use(thread, "problems__comment", { problem, text })).toMatchObject({ isError: true });
    }
    expect(yield* host.problems.get((yield* host.latest).id)).toMatchObject({ title: "tide", comments: [], links: [] });
  }),
);

it.effect("recognizes a GitHub pull request by its short name when adding and removing links", () =>
  Effect.gen(function* () {
    const host = yield* makeProblemHost;
    const { thread, name: problem } = yield* reported(host, yield* host.zone, "tide");
    const pull = "https://github.com/team/loft/pull/42";
    for (const addLink of [pull, "team/loft#42"]) {
      yield* host.use(thread, "problems__update", { problem, addLink });
    }
    expect((yield* host.latest).links).toEqual([pull]);
    yield* host.use(thread, "problems__update", { problem, removeLink: "team/loft#42" });
    expect((yield* host.latest).links).toEqual([]);
  }),
);

it.effect("reads a problem by a link as with the tool, and only to who may use that", () =>
  Effect.gen(function* () {
    const host = yield* makeProblemHost;
    const [zoneId, elsewhere] = [yield* host.zone, yield* host.zone];
    const { thread, name } = yield* reported(host, zoneId, "tide");
    const { id } = yield* host.latest;
    const agent = yield* host.threadIn(zoneId);

    const { text } = yield* host.use(agent, "problems__read", { problems: [name] });
    const read = yield* host.readMention(agent, "problem", id);
    expect(read).toMatchObject({ isError: false });
    expect(read.text).toContain("the tide is not there");
    expect(read.text.split("\n")[0]).toBe(text.split("\n")[0]);

    const other = yield* host.readMention(yield* host.threadIn(elsewhere), "problem", id);
    const unknown = yield* host.readMention(agent, "problem", crypto.randomUUID());
    expect(other).toMatchObject({ isError: true });
    expect(other.text).toBe(unknown.text);

    yield* host.fromOutside(thread);
    expect(yield* host.readMention(thread, "problem", id)).toMatchObject({ isError: true });
  }),
);

it.effect("says in each answer which report it is of, by which the app finds the problem", () =>
  Effect.gen(function* () {
    const host = yield* makeProblemHost;
    const zoneId = yield* host.zone;
    const [one, other] = [yield* host.threadIn(zoneId), yield* host.threadIn(zoneId)];
    const first = reportIn(yield* host.told(one, MEMORY));
    const again = reportIn(yield* host.told(one, { ...MEMORY, title: "Still too little memory" }));
    const joined = reportIn(yield* host.told(other, { ...MEMORY, title: "No memory" }));
    expect(again).toBe(first);

    const { reports } = yield* host.latest;
    expect(reports.map((id) => id.slice(0, 8))).toEqual([first, joined]);
  }),
);

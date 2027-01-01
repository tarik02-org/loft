// @module-tag database
import { levelNamed } from "@loft/domain/Level";
import type { Level } from "@loft/domain/Level";
import { ModelId } from "@loft/domain/Model";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

import { forFile } from "./support/forFile.ts";
import { makeOutside, message } from "./support/kits/outsideKit.ts";
import { call } from "./support/plain.ts";

// The choice must pass through the signed-in RPC and change what another agent may do.
const { owner, server, token } = await forFile(makeOutside);
const projects = { _tag: "Own", what: "projects" } as const;
const things = [projects];
const standard = levelNamed([], "work");
const approve = { _tag: "Approved" } as const;
const decline = { _tag: "Declined", note: "Stay here" } as const;

const start = (source: Level, client = owner) =>
  client["threads.start"]({
    place: { parentId: null, environmentIds: [] },
    model: ModelId.make("demo/echo"),
    effort: null,
    level: source.id,
    message: message(call("start_project", { name: "Tea", task: "Make it", wait: false })),
  });

const asking = Effect.fnUntraced(function* (source = standard, client = owner) {
  const { id: threadId } = yield* start(source, client);
  const open = owner["requests.ofThread"]({ threadId });
  const [request] = yield* open.pipe(waitUntil("permission to start a project", (all) => all.length > 0));
  const { id: requestId } = yield* Effect.fromNullishOr(request);
  return { threadId, requestId, open };
});

for (const [answer, word] of [
  [approve, "allow"],
  [decline, "never"],
] as const) {
  it.live(`adds ${word} for every thread on the level`, () =>
    Effect.gen(function* () {
      const source = yield* owner["levels.create"]({ name: word, lines: [] });
      const { requestId, open } = yield* asking(source);

      yield* owner["requests.answer"]({ requestId, answer, level: { source, things } });
      expect(yield* owner["levels.list"]()).toContainEqual({ ...source, lines: [{ thing: projects, word }] });
      expect((yield* open)[0]?.answer).toEqual(answer);
      expect(yield* owner["requests.byHand"]()).toEqual([]);

      const { id: threadId } = yield* start(source);
      const result = yield* owner["threads.turns"]({ threadId, before: 1000 }).pipe(
        Effect.map(({ turns }) =>
          turns
            .flatMap(({ items }) => items)
            .find(({ content }) => content._tag === "ToolResult" && content.name === "start_project"),
        ),
        waitUntil("the result without another question", (item) => item !== undefined),
      );
      expect(result.content).toMatchObject({ isError: word === "never" });
      expect(yield* owner["requests.ofThread"]({ threadId })).toEqual([]);
    }),
  );
}

it.live("copies a built-in level only once for competing answers", () =>
  Effect.gen(function* () {
    const source = levelNamed([], "colleague");
    const { requestId, open } = yield* asking(source);
    const level = { source, copy: "Tea time", things, hideOriginal: source.id, makeDefault: true };

    const results = yield* Effect.forEach(
      [approve, decline],
      (answer) => Effect.result(owner["requests.answer"]({ requestId, answer, level })),
      { concurrency: 2 },
    );

    expect(results.filter(Result.isSuccess)).toHaveLength(1);
    const allowed = results[0] !== undefined && Result.isSuccess(results[0]);
    expect((yield* open)[0]?.answer).toEqual(allowed ? approve : decline);
    const copies = (yield* owner["levels.list"]()).filter((one) => one.name === level.copy);
    expect(copies).toHaveLength(1);
    expect(yield* owner["settings.get"]()).toMatchObject({
      level: copies[0]?.id,
      hiddenLevels: expect.arrayContaining([source.id]),
    });
    expect(
      yield* Effect.flip(
        owner["requests.answer"]({
          requestId,
          answer: allowed ? approve : decline,
          level: { ...level, copy: "Again" },
        }),
      ),
    ).toMatchObject({ _tag: "Rejected" });
    expect((yield* owner["levels.list"]()).some(({ name }) => name === "Again")).toBe(false);
    expect(copies[0]?.lines).toEqual([
      ...source.lines,
      { thing: { _tag: "Own", what: "bring", target: "template/*" }, word: "ask" },
      { thing: projects, word: allowed ? "allow" : "never" },
    ]);
  }),
);

it.live("keeps the question open for a stale or unoffered choice", () =>
  Effect.gen(function* () {
    const source = yield* owner["levels.create"]({ name: "Day", lines: [] });
    const { requestId, open } = yield* asking(source);
    const duplicate = yield* owner["levels.create"]({ name: "Allowed", lines: [{ thing: projects, word: "allow" }] });
    const conflict = yield* owner["levels.create"]({ name: "Denied", lines: [{ thing: projects, word: "never" }] });

    for (const level of [
      { source: standard, copy: "Wrong source", things, hideOriginal: "ask" },
      { source: duplicate, things },
      { source: conflict, things },
      { source, things: [projects, projects] },
      { source, things: [{ _tag: "Own", what: "commands" }] },
      { source: standard, things },
      { source: standard, copy: source.name, things },
      { source: { ...source, name: "Night" }, things },
    ] as const) {
      expect(yield* Effect.flip(owner["requests.answer"]({ requestId, answer: approve, level }))).toMatchObject({
        _tag: "Rejected",
      });
    }

    expect(yield* owner["levels.list"]()).toContainEqual(source);
    expect((yield* open)[0]?.answer).toBeNull();
    yield* owner["requests.answer"]({ requestId, answer: decline });
  }),
);

it.live("does not let even an unlimited app change a level with an answer", () =>
  Effect.gen(function* () {
    const scripted = yield* server.loft((yield* token(null)).bearer);
    const source = yield* owner["levels.create"]({ name: "Private", lines: [] });
    const { requestId, open } = yield* asking(source);

    expect(
      yield* Effect.flip(scripted["requests.answer"]({ requestId, answer: approve, level: { source, things } })),
    ).toMatchObject({ _tag: "SessionNeeded" });

    expect(yield* owner["levels.list"]()).toContainEqual(source);
    expect((yield* open)[0]?.answer).toBeNull();
    yield* owner["requests.answer"]({ requestId, answer: decline });
  }),
);

it.live("cannot turn a request made for an app into a level rule", () =>
  Effect.gen(function* () {
    const app = yield* token(null);
    const source = yield* owner["levels.create"]({ name: "Apps", lines: [] });
    const { requestId, open } = yield* asking(source, yield* server.loft(app.bearer));
    expect((yield* open)[0]?.programs).toContain(app.name);

    expect(
      yield* Effect.flip(owner["requests.answer"]({ requestId, answer: approve, level: { source, things } })),
    ).toMatchObject({ _tag: "Rejected" });
    expect((yield* open)[0]?.answer).toBeNull();
    yield* owner["requests.answer"]({ requestId, answer: decline });
  }),
);

it.live("does not also remember an answer by hand", () =>
  Effect.gen(function* () {
    const source = yield* owner["levels.create"]({ name: "One place", lines: [] });
    const { requestId, open } = yield* asking(source);
    const answer = { ...approve, longer: { things, place: { _tag: "Thread" }, lasting: { _tag: "Good" } } } as const;

    expect(
      yield* Effect.flip(owner["requests.answer"]({ requestId, answer, level: { source, things } })),
    ).toMatchObject({ _tag: "Rejected" });
    expect((yield* open)[0]?.answer).toBeNull();
    expect(yield* owner["requests.byHand"]()).toEqual([]);
    expect(yield* owner["levels.list"]()).toContainEqual(source);
    yield* owner["requests.answer"]({ requestId, answer: decline });
  }),
);

it.live("rolls back the new rule if the answer does not fit the question", () =>
  Effect.gen(function* () {
    const source = yield* owner["levels.create"]({ name: "Letters", lines: [] });
    const { requestId, open } = yield* asking(source);
    const answer = { ...approve, letter: "Send this instead" };
    const before = yield* owner["settings.get"]();
    const level = { source: standard, copy: "Letters copy", things, hideOriginal: standard.id, makeDefault: true };

    expect(yield* Effect.flip(owner["requests.answer"]({ requestId, answer, level }))).toMatchObject({
      _tag: "Rejected",
    });
    expect(yield* owner["settings.get"]()).toEqual(before);
    expect((yield* owner["levels.list"]()).some(({ name }) => name === level.copy)).toBe(false);

    expect(
      yield* Effect.flip(owner["requests.answer"]({ requestId, answer, level: { source, things } })),
    ).toMatchObject({ _tag: "Rejected" });
    expect((yield* open)[0]?.answer).toBeNull();
    expect(yield* owner["levels.list"]()).toContainEqual(source);
    yield* owner["requests.answer"]({ requestId, answer: decline });
  }),
);

it.live("does not overwrite a concurrent edit from a second request", () =>
  Effect.gen(function* () {
    const source = yield* owner["levels.create"]({ name: "Shared", lines: [] });
    const first = yield* asking();
    const second = yield* asking();
    const request = yield* Effect.fromNullishOr((yield* first.open)[0]);
    const specific = yield* Effect.fromNullishOr(
      request.ask._tag === "Approval" ? request.ask.asked?.steps[0] : undefined,
    );
    expect(specific).not.toEqual(things);

    const outcomes = yield* Effect.forEach(
      [
        { ...first, things: specific },
        { ...second, things },
      ],
      ({ requestId, things: chosen }) =>
        Effect.result(owner["requests.answer"]({ requestId, answer: approve, level: { source, things: chosen } })),
      { concurrency: 2 },
    );
    expect(outcomes.filter(Result.isSuccess)).toHaveLength(1);
    const firstWon = outcomes[0] !== undefined && Result.isSuccess(outcomes[0]);
    const pending = firstWon ? second : first;
    expect((yield* pending.open)[0]?.answer).toBeNull();
    expect(yield* owner["levels.list"]()).toContainEqual({
      ...source,
      lines: (firstWon ? specific : things).map((thing) => ({ thing, word: "allow" })),
    });
    yield* owner["requests.answer"]({ requestId: pending.requestId, answer: decline });
  }),
);

it.live("merges copy preferences without losing another hidden level or its order", () =>
  Effect.gen(function* () {
    yield* owner["settings.change"]({ levelOrder: ["work", "ask"], hiddenLevels: ["ask"] });
    const source = yield* owner["levels.create"]({ name: "Draft", lines: [] });
    const copy = yield* owner["levels.create"]({
      name: "Final",
      lines: [],
      hideOriginal: source.id,
      makeDefault: true,
    });
    yield* owner["levels.create"]({ name: "Another", lines: [], hideOriginal: source.id });

    expect(yield* owner["settings.get"]()).toMatchObject({
      levelOrder: ["work", "ask"],
      hiddenLevels: ["ask", source.id],
      level: copy.id,
    });
  }),
);

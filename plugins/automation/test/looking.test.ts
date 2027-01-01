import { Rejected } from "@loft/domain/error";
import type { Thread, ThreadId } from "@loft/domain/Thread";
import { passing, waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import type { Comes, SaveAutomation } from "../src/Automation.ts";
import { Sources, makeSource } from "../src/contract/Sources.ts";
import { makeAutomationHere, saved } from "./automationHere.ts";

const Wanted = Schema.Struct({ query: Schema.String });
const decodeWanted = Schema.decodeUnknownEffect(Wanted);
const TRIGGER: Comes = { _tag: "Comes", source: "sea/search", wanted: { query: "high" }, minutes: 5 };

/** What goes on by itself gets its turns, until it waits for the clock again. */
const settled = Effect.repeat(Effect.yieldNow, { times: 2000 });

/** Automations with one source: a sea of which a test says what is in it. */
const makeSea = Effect.gen(function* () {
  const here = yield* makeAutomationHere();
  const { context, ...automations } = yield* here.start;
  const { sent } = here;
  const sea = {
    holds: [] as ReadonlyArray<string>,
    problem: undefined as string | undefined,
    looks: 0,
    /** What happens while it is looked at. */
    meanwhile: Effect.void,
  };
  const begun: Array<{ readonly thing: string; readonly threadId: ThreadId }> = [];

  const source = makeSource({
    id: "sea/search",
    cause: "something came into the sea",
    wants: Effect.succeed("`{ query }`"),
    form: Wanted,
    read: (written) =>
      Effect.mapError(
        decodeWanted(written),
        () => new Rejected({ reason: { _tag: "Invalid" }, detail: "Say a query" }),
      ),
    describe: ({ query }) => Effect.succeed(`the sea of ${query}`),
    look: () =>
      Effect.gen(function* () {
        sea.looks += 1;
        const { holds, problem } = sea;
        yield* sea.meanwhile;
        return yield* problem === undefined
          ? Effect.succeed(
              holds.map((thing) => ({
                id: thing,
                about: { title: `About ${thing}` },
                begun: (threadId: ThreadId) => Effect.sync(() => void begun.push({ thing, threadId })),
              })),
            )
          : new Rejected({ reason: { _tag: "Unavailable" }, detail: problem });
      }),
  });
  return {
    ...here,
    automations,
    sea,
    begun,
    plug: Layer.build(Sources.add(source)).pipe(Effect.provideContext(context)),
    /** One that begins a thread for each, or goes on in one. */
    make: (thread: Thread, more: Partial<SaveAutomation> = {}) =>
      automations.create(saved(thread, { title: "Tides", prompt: "Look after it", trigger: TRIGGER, ...more }), null),
    /** What agents were told of, once the source was looked at so often from now on. */
    after: (times: number) =>
      Effect.gen(function* () {
        const from = sea.looks;
        yield* Effect.sync(() => sea.looks).pipe(
          passing("1 minute"),
          waitUntil("it to look", (looks) => looks >= from + times),
        );
        yield* settled;
        return sent.map(({ asking }) => (asking.request === undefined ? null : JSON.parse(asking.request.body)));
      }),
    now: Effect.map(automations.list, ([one]) => one),
  };
});
const plugged = Effect.gen(function* () {
  const host = yield* makeSea;
  yield* host.plug;
  return { ...host, thread: yield* host.thread() };
});
const about = (...things: ReadonlyArray<string>) => things.map((thing) => ({ title: `About ${thing}` }));

it.effect("runs once for each that comes in, tells of it as of a stranger, and not of what was there", () =>
  Effect.gen(function* () {
    const { sea, sent, begun, make, after, thread, now } = yield* plugged;
    sea.holds = ["old"];
    yield* make(thread);
    expect(yield* after(2)).toEqual([]);
    sea.holds = ["old", "one", "two"];
    expect(yield* after(1)).toEqual(about("one", "two"));
    expect(yield* after(2)).toEqual(about("one", "two"));
    expect(sent[0]?.asking).toMatchObject({
      text: "Look after it",
      request: { cause: "something came into the sea", headers: {}, isCut: false },
    });
    expect(begun).toEqual([
      { thing: "one", threadId: sent[0]?.threadId },
      { thing: "two", threadId: sent[1]?.threadId },
    ]);
    expect(yield* now).toMatchObject({ looksAt: "the sea of high", problem: null, lastRun: { state: "Started" } });
  }),
);

it.effect("counts one again that was gone, but none that a single look has missed", () =>
  Effect.gen(function* () {
    const { sea, make, after, thread } = yield* plugged;
    sea.holds = ["one"];
    yield* make(thread);
    sea.holds = [];
    yield* after(1);
    sea.holds = ["one"];
    expect(yield* after(1)).toEqual([]);
    sea.holds = [];
    yield* after(2);
    sea.holds = ["one"];
    expect(yield* after(1)).toEqual(about("one"));
  }),
);

it.effect("leaves what is too much for now to a later look, and loses none", () =>
  Effect.gen(function* () {
    const { sea, loft, make, after, thread } = yield* plugged;
    yield* make(thread, { destination: { _tag: "Thread", threadId: thread.id } });
    loft.unread = 18;
    sea.holds = ["one", "two", "three"];
    expect(yield* after(1)).toEqual(about("one", "two"));
    loft.unread = 20;
    expect(yield* after(1)).toHaveLength(2);
    loft.unread = 0;
    expect(yield* after(1)).toEqual(about("one", "two", "three"));
  }),
);

it.effect("runs at most sixty times in an hour, and the rest after that", () =>
  Effect.gen(function* () {
    const { sea, make, after, thread } = yield* plugged;
    yield* make(thread);
    sea.holds = Array.from({ length: 70 }, (_, index) => `${index}`);
    expect(yield* after(1)).toHaveLength(60);
    expect(yield* after(5)).toHaveLength(60);
    expect(yield* after(8)).toHaveLength(70);
  }),
);

it.effect("says why it could not look, and then goes on with what came in meanwhile", () =>
  Effect.gen(function* () {
    const { sea, make, after, thread, now } = yield* plugged;
    sea.holds = ["old"];
    yield* make(thread);
    sea.holds = ["old", "one"];
    sea.problem = "The sea is rough";
    expect(yield* after(2)).toEqual([]);
    expect(yield* now).toMatchObject({ isOn: true, problem: "The sea is rough" });
    sea.problem = undefined;
    expect(yield* after(1)).toEqual(about("one"));
    expect(yield* now).toMatchObject({ problem: null });
  }),
);

it.effect("is not made of what cannot be looked at, nor without a project", () =>
  Effect.gen(function* () {
    const { sea, automations, make, thread } = yield* plugged;
    sea.problem = "This is no search";
    expect(yield* Effect.flip(make(thread))).toMatchObject({ detail: "This is no search" });
    sea.problem = undefined;
    expect(yield* Effect.flip(make(thread, { projectId: null }))).toMatchObject({ _tag: "Rejected" });
    sea.holds = ["one", "two"];
    expect(yield* automations.count(TRIGGER, thread.projectId)).toBe(2);
    expect(yield* automations.list).toEqual([]);
  }),
);

it.effect("waits for a source whose plugin does not run, and says so", () =>
  Effect.gen(function* () {
    const { sea, plug, make, sent, now, thread: newThread } = yield* makeSea;
    const thread = yield* newThread();
    yield* Effect.scoped(Effect.andThen(plug, make(thread)));
    const seen = yield* now.pipe(
      passing("1 minute"),
      waitUntil("it to say so", (one) => (one?.problem ?? null) !== null),
    );
    expect(seen).toMatchObject({ isOn: true, looksAt: null, problem: expect.stringContaining("does not run") });
    sea.holds = ["one"];
    yield* plug;
    yield* now.pipe(
      passing("1 minute"),
      waitUntil("a run", (one) => (one?.lastRun ?? null) !== null),
    );
    expect(sent).toHaveLength(1);
  }),
);

it.effect("begins anew when it is turned on or looks at something else, and not when it is only called otherwise", () =>
  Effect.gen(function* () {
    const { sea, automations, make, after, thread } = yield* plugged;
    const made = yield* make(thread);
    const { id, projectId, title, prompt, destination } = made;
    yield* automations.turn(id, false);
    sea.holds = ["one"];
    yield* automations.turn(id, true);
    expect(yield* after(1)).toEqual([]);
    sea.holds = ["one", "two"];
    const same = { projectId, title, prompt, destination, isOn: true };
    yield* automations.save(id, { ...same, title: "Waves", trigger: { ...TRIGGER, minutes: 10 } }, null);
    expect(yield* after(1)).toEqual(about("two"));
    sea.holds = ["one", "two", "three"];
    yield* automations.save(id, { ...same, trigger: { ...TRIGGER, wanted: { query: "low" } } }, null);
    expect(yield* after(1)).toEqual(about("two"));
  }),
);

it.effect("does nothing with what a look has found if it was turned off meanwhile", () =>
  Effect.gen(function* () {
    const { sea, automations, make, after, sent, thread } = yield* plugged;
    const { id } = yield* make(thread);
    const isOff = yield* Deferred.make<void>();
    sea.holds = ["one"];
    sea.meanwhile = Deferred.await(isOff);
    yield* after(1);
    yield* automations.turn(id, false);
    yield* Deferred.succeed(isOff, undefined);
    yield* settled;
    expect(sent).toEqual([]);
  }),
);

it.effect("is set up by an agent too, which is told what there is to look at", () =>
  Effect.gen(function* () {
    const { sea, use, intended, after, thread, now } = yield* plugged;
    const said = { title: "Tides", message: "Look after it" };
    const asked = yield* use(thread, "automation__schedule", { ...said, comes_in: { source: "search" } });
    const wrong = yield* use(thread, "automation__schedule", {
      ...said,
      comes_in: { source: "sea/search", wanted: {} },
    });
    const input = { ...said, comes_in: { source: "sea/search", wanted: { query: "high" } } };
    const [intent] = yield* intended(thread, "automation__schedule", input);
    const made = yield* use(thread, "automation__schedule", input);
    sea.holds = ["one"];
    expect(asked).toMatchObject({ isError: true, text: expect.stringContaining("`sea/search`: `{ query }`") });
    expect(wrong).toEqual({ isError: true, text: "Say a query" });
    expect(intent).toMatchObject({
      target: "this-thread",
      detail: expect.stringContaining("comes into the sea of high, looked at every 5 minutes"),
    });
    expect(made.isError).toBe(false);
    expect(yield* now).toMatchObject({ madeBy: thread.id, trigger: TRIGGER });
    expect(yield* after(1)).toEqual(about("one"));
  }),
);

it.effect("does not look for a thread that is put away, and tells it all that came in at once as it is back", () =>
  Effect.gen(function* () {
    const { sea, sent, begun, make, after, thread, putAway, automations } = yield* plugged;
    const { id } = yield* make(thread, { destination: { _tag: "Thread", threadId: thread.id } });
    yield* after(1);
    yield* putAway(thread, "project");
    const { looks } = sea;
    sea.holds = ["one", "two"];
    yield* TestClock.adjust("1 hour");
    yield* settled;
    expect(sea.looks).toBe(looks);
    yield* putAway(thread, undefined);
    const [only] = yield* Effect.sync(() => [...sent]).pipe(waitUntil("what came in", (all) => all.length > 0));
    expect(only?.threadId).toBe(thread.id);
    expect(only?.asking.text).toMatch(/Tides.*2 new/);
    expect(only?.asking.text).toContain("Look after it");
    expect(only?.asking.request?.body).toContain("About two");
    expect(begun).toEqual([]);
    yield* after(2);
    expect(sent).toHaveLength(1);
    expect(yield* automations.runs(id)).toMatchObject([{ state: "Skipped" }]);
    sea.holds = ["one", "two", "three"];
    yield* after(1);
    expect(sent.map(({ asking }) => asking.text)[1]).toBe("Look after it");
  }),
);

it.effect("says nothing to a thread that is back where nothing has come in", () =>
  Effect.gen(function* () {
    const { sea, sent, make, after, thread, putAway, now } = yield* plugged;
    sea.holds = ["old"];
    yield* make(thread, { destination: { _tag: "Thread", threadId: thread.id } });
    yield* putAway(thread, "project");
    yield* TestClock.adjust("1 hour");
    yield* putAway(thread, undefined);
    yield* after(2);
    expect(sent).toEqual([]);
    expect(yield* now).toMatchObject({ paused: null });
  }),
);

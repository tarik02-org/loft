import type { Thread } from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import type { SaveAutomation, Trigger } from "../src/Automation.ts";
import { makeAutomationHere, NEW_THREAD, NOON, saved } from "./automationHere.ts";

// What becomes of automations while their thread or their project is settled, and what is told of them after that.
// Those that look at something are in `looking.test.ts`, and requests in `requested.test.ts`.

const HOUR = 3_600_000;
const HOURLY: Trigger = { _tag: "Every", minutes: 60 };

const desk = Effect.gen(function* () {
  const here = yield* makeAutomationHere();
  const server = yield* here.start;
  const thread = yield* here.thread();
  const make = (more: Partial<SaveAutomation> = {}) =>
    server.create(
      saved(thread, { trigger: HOURLY, destination: { _tag: "Thread", threadId: thread.id }, ...more }),
      null,
    );
  return { ...here, server, own: thread, make };
});
/** What agents were told, once it is so much, with no more time going by. */
const told = ({ sent }: Pick<Effect.Success<typeof desk>, "sent">, count: number) =>
  Effect.sync(() => [...sent]).pipe(waitUntil(`${count} messages`, (all) => all.length >= count));
const textOf = (one: { readonly asking: { readonly text: string } } | undefined) => one?.asking.text ?? "";
const pausedBy = ({ list }: Effect.Success<typeof desk>["server"]) =>
  Effect.map(list, (all) => Object.fromEntries(all.map(({ title, paused }) => [title, paused])));
/** So that each time comes by itself: what sleeps until one has to sleep before the clock moves. */
const pass = (minutes: number) =>
  Effect.forEach(
    Array.from({ length: minutes / 10 }),
    () => Effect.andThen(TestClock.adjust("10 minutes"), Effect.repeat(Effect.yieldNow, { times: 200 })),
    { discard: true },
  );

it.effect("runs nothing for a thread that is put away, and tells it all it missed in one message once it is back", () =>
  Effect.gen(function* () {
    const here = yield* desk;
    const { server, own, make, putAway, sent, store } = here;
    const hourly = yield* make({ title: "Each hour", prompt: "Read the tide" });
    const once = yield* make({
      title: "Look again",
      prompt: "Is it high water?",
      trigger: { _tag: "Once", at: NOON + 90 * 60_000 },
    });
    yield* make({ title: "Tomorrow", trigger: { _tag: "Once", at: NOON + 30 * HOUR } });
    yield* putAway(own, "project");
    yield* pass(310);
    expect(sent).toEqual([]);
    expect(yield* pausedBy(server)).toEqual({
      Tomorrow: { by: "project", missed: 0 },
      "Look again": { by: "project", missed: 1 },
      "Each hour": { by: "project", missed: 5 },
    });
    expect(yield* server.runs(hourly.id)).toEqual([]);

    yield* putAway(own, undefined);
    const [only, ...others] = yield* told(here, 1);
    expect(others).toEqual([]);
    expect(only).toMatchObject({ threadId: own.id, asking: { standing: null, note: expect.any(String) } });
    expect(textOf(only)).toMatch(/Each hour.*5 times/);
    expect(textOf(only)).toContain("Read the tide");
    expect(textOf(only)).toMatch(/Look again.*2026-01-01T13:30/);
    expect(textOf(only)).toContain("Is it high water?");
    expect(textOf(only)).not.toContain("Tomorrow");
    expect(Object.values(yield* pausedBy(server))).toEqual([null, null, null]);
    expect(yield* server.runs(hourly.id)).toMatchObject([{ state: "Skipped", threadId: null }]);
    expect(yield* server.runs(once.id)).toMatchObject([{ state: "Skipped" }]);
    // It goes on with the times that it had.
    expect((yield* store.get(hourly.id))?.nextAt).toBe(NOON + 6 * HOUR);
    yield* pass(60);
    expect(textOf((yield* told(here, 2))[1])).toBe("Read the tide");
  }),
);

it.effect("says nothing to a thread that is back where nothing would have run", () =>
  Effect.gen(function* () {
    const { own, make, putAway, sent } = yield* desk;
    yield* make();
    yield* putAway(own, "thread");
    yield* pass(30);
    yield* putAway(own, undefined);
    yield* pass(20);
    expect(sent).toEqual([]);
    yield* pass(20);
    expect(sent.map(({ asking }) => asking.text)).toEqual(["What is new?"]);
  }),
);

it.effect("tells it once also where the server was started anew meanwhile", () =>
  Effect.gen(function* () {
    const here = yield* desk;
    const { server, start, own, make, putAway } = here;
    yield* make({ title: "Each hour" });
    yield* putAway(own, "project");
    yield* pass(130);
    yield* server.stop;
    yield* putAway(own, undefined);
    yield* start;
    const [only] = yield* told(here, 1);
    expect(textOf(only)).toMatch(/Each hour.*2 times/);
    yield* pass(10);
    expect(here.sent).toHaveLength(1);
  }),
);

it.effect("begins nothing new in a settled project, and tells the thread that had it made, or else the first one", () =>
  Effect.gen(function* () {
    const here = yield* desk;
    const { server, own, make, thread, putAway, use, sent } = here;
    const second: Thread = yield* thread({ projectId: own.projectId });
    yield* make({ title: "By the person", destination: NEW_THREAD });
    yield* use(second, "automation__schedule", {
      title: "By an agent",
      message: "Report",
      every_minutes: 60,
      new_thread: true,
    });
    yield* here.settleProject(own.projectId, true);
    yield* Effect.forEach([own, second], (one) => putAway(one, "project"));
    yield* pass(180);
    expect(sent).toEqual([]);
    yield* here.settleProject(own.projectId, false);
    yield* Effect.forEach([own, second], (one) => putAway(one, undefined));
    const both = yield* told(here, 2);
    const byThread = new Map(both.map((one) => [one.threadId, textOf(one)]));
    expect(byThread.get(own.id)).toContain("By the person");
    expect(byThread.get(second.id)).toContain("By an agent");
    expect(both.every(({ begun }) => begun === undefined)).toBe(true);
    expect((yield* server.list).every(({ paused }) => paused === null)).toBe(true);
  }),
);

it.effect("forgets what was missed once somebody turns it off", () =>
  Effect.gen(function* () {
    const { server, own, make, putAway, sent } = yield* desk;
    const { id } = yield* make();
    yield* putAway(own, "project");
    yield* pass(180);
    yield* server.turn(id, false);
    yield* putAway(own, undefined);
    yield* pass(10);
    expect(sent).toEqual([]);
  }),
);

it.effect(
  "holds a project open for as long as one is on that would run, and not one that writes to a settled thread",
  () =>
    Effect.gen(function* () {
      const { own, make, putAway, outcomes } = yield* desk;
      yield* make({ title: "Each hour" });
      const planned = [{ _tag: "NotYet", projectId: own.projectId, because: "Each hour is planned", isPlanned: true }];
      expect(yield* outcomes).toEqual(planned);
      // Settling never asks whether something is settled.
      yield* putAway(own, "project");
      expect(yield* outcomes).toEqual(planned);
      yield* putAway(own, "thread");
      expect(yield* outcomes).toEqual([]);
    }),
);

import { waitUntil } from "@loft/domain/testing/waiting";
import type { Thread } from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Result from "effect/Result";

import { makeEventTools } from "../src/events/eventTools.ts";
import { Subscriptions } from "../src/events/Subscriptions.ts";
import { makeAccessHere } from "./support/kits/accessHere.ts";
import { makeEventsHere, titles } from "./support/kits/eventsHere.ts";

// What an agent can do about events, and what the person is asked of that, without a server.

const desk = Effect.gen(function* () {
  const [here, rights] = [yield* makeEventsHere(), yield* makeAccessHere()];
  const server = yield* here.start;
  /** The agent of a thread of its own, that calls the tools. */
  const agent = Effect.gen(function* () {
    const thread = yield* here.thread();
    const place = { zoneId: rights.usualZone, projectIds: [thread.projectId] };
    rights.projects.set(thread.projectId, place);
    rights.threads.set(thread.id, place);
    const tools = yield* makeEventTools(thread.id).pipe(
      Effect.provideContext(Context.add(rights.context, Subscriptions, server)),
    );
    const use = Effect.fnUntraced(function* (name: string, input: object = {}) {
      const tool = yield* Effect.orDie(Effect.fromNullishOr(tools.find((one) => one.name === name)));
      const callId = yield* rights.call;
      const came = yield* Effect.result(
        tool.run(input, { callId, inScript: false, output: () => {}, resumes: () => false }),
      );
      return Result.isSuccess(came)
        ? { text: Tool.outputOf(came.success).text, isError: false }
        : { text: came.failure.message, isError: true };
    });
    return { ...thread, use };
  });
  /** The person is asked for this one thing, and answers so. */
  const asked = Effect.fnUntraced(function* (
    { id }: Pick<Thread, "id">,
    calling: ReturnType<Effect.Success<typeof agent>["use"]>,
    answer: "Approved" | "Declined",
  ) {
    const waiting = yield* Effect.forkChild(calling, { startImmediately: true });
    const [request] = yield* rights.asked(id);
    yield* rights.answer(request, { _tag: answer });
    return { ask: request?.ask, came: yield* Fiber.join(waiting) };
  });
  return { ...here, server, agent, asked };
});
const ISSUES = { server: "tracker", event: "issue.opened", arguments: '{"project":"loft"}', note: "Fix it" };

it.effect("subscribes to a server once the person agreed, who sees what for, and hears of it", () =>
  Effect.gen(function* () {
    const { server, tracker, agent, asked, heard } = yield* desk;
    const own = yield* agent;
    const listed = yield* own.use("list_events");
    const none = yield* asked(own, own.use("subscribe_to_event", ISSUES), "Declined");
    const before = yield* server.list;
    const { ask, came } = yield* asked(own, own.use("subscribe_to_event", ISSUES), "Approved");
    tracker.open("one", { project: "loft" });
    expect(listed.text).toContain("issue.opened: An issue was opened.");
    expect(listed.text).toContain("# Loft");
    expect([none.came.isError, before]).toEqual([true, []]);
    expect(ask).toMatchObject({
      _tag: "Approval",
      action: { kind: "event.subscribe", target: "tracker/issue.opened", detail: expect.stringContaining("Fix it") },
    });
    expect(came).toMatchObject({ isError: false, text: expect.stringContaining("Subscribed to tracker/issue.opened") });
    expect(titles(yield* heard(own, 1))).toEqual(["one"]);
    expect(yield* server.list).toMatchObject([{ by: "agent", note: "Fix it" }]);
  }),
);

it.effect("subscribes to other threads of Loft without asking anybody", () =>
  Effect.gen(function* () {
    const { server, agent } = yield* desk;
    const own = yield* agent;
    const { isError } = yield* own.use("subscribe_to_event", { server: "loft", event: "thread.ended", note: "Look" });
    expect(isError).toBe(false);
    expect(yield* server.list).toMatchObject([{ server: "Loft", event: "thread.ended" }]);
  }),
);

it.effect("is told what is wrong with what it wants, before the person is asked", () =>
  Effect.gen(function* () {
    const { server, agent } = yield* desk;
    const own = yield* agent;
    const refused = (more: object) =>
      Effect.map(own.use("subscribe_to_event", { ...ISSUES, ...more }), ({ text, isError }) => (isError ? text : ""));
    expect([
      yield* refused({ server: "other" }),
      yield* refused({ arguments: "project" }),
      yield* refused({ until: "tomorrow" }),
      yield* refused({ after_events: 0 }),
    ]).toEqual([
      'You cannot use a server "other".',
      "`arguments` is not a JSON object",
      "`until` is not a time, such as 2026-01-31T12:00:00Z",
      expect.stringContaining("`after_events` is not a whole number from 1"),
    ]);
    expect(yield* server.list).toEqual([]);
  }),
);

it.effect("changes the note and the end of its own, and asks the person only for more than they agreed to", () =>
  Effect.gen(function* () {
    const { server, agent, asked, wanted, tracker, inState } = yield* desk;
    const [own, other] = [yield* agent, yield* agent];
    const made = yield* server.subscribe(own.id, wanted({ until: { events: 2, at: null } }));
    const change = (more: object) => own.use("change_subscription", { subscription: made.id, ...more });
    const less = yield* change({ note: "Look at the second commit", after_events: 1 });
    const foreign = yield* other.use("change_subscription", { subscription: made.id, note: "Mine now" });
    const more = yield* asked(own, change({ after_events: 9 }), "Declined");
    tracker.open("one");
    const over = yield* inState(server, made, "Ended");
    expect(less).toMatchObject({ isError: false, text: expect.stringContaining("after the first event") });
    expect(foreign).toEqual({ isError: true, text: `You have no subscription ${made.id}` });
    expect(more).toMatchObject({
      ask: { action: { kind: "event.subscribe", detail: "Look at the second commit" } },
      came: { isError: true },
    });
    // The person said no to more.
    expect(over).toMatchObject({ note: "Look at the second commit", events: 1, state: { reason: "count" } });
  }),
);

it.effect("ends only its own, and hears how much it was not told of", () =>
  Effect.gen(function* () {
    const { server, agent, wanted, tracker, heard, untold } = yield* desk;
    const [own, other] = [yield* agent, yield* agent];
    const mine = yield* server.subscribe(own.id, wanted());
    const foreign = yield* server.subscribe(other.id, wanted());
    tracker.open("one");
    yield* heard(own, 1);
    const refused = yield* own.use("end_subscription", { subscription: foreign.id });
    const ended = yield* own.use("end_subscription", { subscription: mine.id });
    const listed = yield* own.use("list_subscriptions");
    tracker.open("late");
    yield* heard(other, 2);
    yield* untold(own.id).pipe(waitUntil("nothing to tell", (all) => all.length === 0));
    expect(refused.isError).toBe(true);
    expect(ended).toMatchObject({ isError: false, text: expect.stringContaining("One event had come") });
    expect(listed.text).toContain("(agent)");
    expect(listed.text).not.toContain(foreign.id);
  }),
);

import { Rejected } from "@loft/domain/error";
import { CallId } from "@loft/domain/CallId";
import { EnvironmentId } from "@loft/domain/Environment";
import { ModelId } from "@loft/domain/Model";
import { ProjectId } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import type { SaveAutomation, Trigger } from "../src/Automation.ts";
import { makeAutomationHere, NEW_THREAD, NOON, saved } from "./automationHere.ts";

// When automations run, where, and what is kept of that. What requests make of them is in `requested.test.ts`, and those
// that look at something in `looking.test.ts`.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const HOURLY: Trigger = { _tag: "Every", minutes: 60 };
const NEW_PROJECT = {
  _tag: "NewProject",
  environmentIds: [EnvironmentId.make("00000000-0000-4000-8000-000000000002")],
  model: ModelId.make("demo/echo"),
  effort: null,
} as const;

const desk = Effect.gen(function* () {
  const here = yield* makeAutomationHere();
  const server = yield* here.start;
  const thread = yield* here.thread();
  const make = (more: Partial<SaveAutomation> = {}) => server.create(saved(thread, more), null);
  return { ...here, server, own: thread, make };
});
const within = ({ id }: Pick<Thread, "id">) => ({ _tag: "Thread", threadId: id }) as const;

it.effect("begins a thread at its time, with all that was said of it, and only once", () =>
  Effect.gen(function* () {
    const { server, own, make, asked, sent } = yield* desk;
    const destination = { ...NEW_PROJECT, level: "ask" } as const;
    const made = yield* make({ trigger: { _tag: "Once", at: NOON + 10 * MINUTE }, destination });
    yield* TestClock.adjust("9 minutes");
    const early = sent.length;
    const [first] = yield* asked(1);
    yield* TestClock.adjust("2 days");
    expect(made).toMatchObject({ nextAt: NOON + 10 * MINUTE, lastRun: null });
    expect(early).toBe(0);
    expect(sent).toHaveLength(1);
    expect(first).toMatchObject({
      asking: { text: "What is new?", standing: null, isPersons: true },
      begun: {
        title: "Look around",
        place: { parentId: own.projectId, environmentIds: NEW_PROJECT.environmentIds },
        model: "demo/echo",
        level: "ask",
      },
    });
    expect(yield* server.runs(made.id)).toMatchObject([{ state: "Started", threadId: first?.threadId }]);
    expect(yield* server.list).toMatchObject([{ nextAt: null, lastRun: { state: "Started" } }]);
  }),
);

it.effect("comes to a thread that is there, and lets a time pass while that has not read the last one", () =>
  Effect.gen(function* () {
    const { server, own, make, asked, sent, loft } = yield* desk;
    const { id } = yield* make({ trigger: HOURLY, destination: within(own) });
    const [first] = yield* asked(1);
    loft.unread = 1;
    yield* TestClock.adjust("1 hour");
    loft.unread = 0;
    yield* asked(2);
    expect(first).toMatchObject({ threadId: own.id, asking: { text: "What is new?" } });
    expect(first?.begun).toBeUndefined();
    expect(sent).toHaveLength(2);
    expect(yield* server.runs(id)).toMatchObject([
      { state: "Started" },
      { state: "Skipped", detail: "The thread had not read the last message yet" },
      { state: "Started" },
    ]);
  }),
);

it.effect("makes up for one time that passed while no server was there, and lets a time of the day pass", () =>
  Effect.gen(function* () {
    const { server, start, store, make, asked } = yield* desk;
    const once = yield* make({ title: "Once", trigger: { _tag: "Once", at: NOON + HOUR } });
    const often = yield* make({ title: "Often", trigger: HOURLY });
    const daily = yield* make({ title: "Daily", trigger: { _tag: "Cron", expression: "0 13 * * *", timeZone: "UTC" } });
    yield* server.stop;
    yield* TestClock.adjust("330 minutes");
    const next = yield* start;
    // The next time of the hourly one is half an hour away.
    const both = yield* asked(2, "1 second");
    // Whatever else was due would have come by then.
    yield* TestClock.adjust("20 minutes");
    const states = yield* Effect.forEach([once, often, daily], ({ id }) =>
      Effect.map(next.runs(id), (all) => all.map(({ state, detail }) => [state, detail])),
    );
    expect(new Set(both.map(({ begun }) => begun?.title))).toEqual(new Set(["Once", "Often"]));
    expect(states).toEqual([[["Started", null]], [["Started", null]], [["Skipped", "Loft was off at that time"]]]);
    // It keeps to the times that it had.
    expect((yield* store.get(often.id))?.nextAt).toBe(NOON + 6 * HOUR);
    expect((yield* store.get(daily.id))?.nextAt).toBe(NOON + 25 * HOUR);
  }),
);

it.effect("does nothing while its project is deleted, makes up for nothing after that, and goes on", () =>
  Effect.gen(function* () {
    const { server, own, projects, make, asked, sent } = yield* desk;
    const often = yield* make({ title: "Often", trigger: HOURLY });
    const once = yield* make({ title: "Once", trigger: { _tag: "Once", at: NOON + 2 * HOUR } });
    const [first] = yield* asked(1);
    const deleted = projects.splice(0);
    yield* TestClock.adjust("150 minutes");
    const meanwhile = {
      sent: sent.length,
      listed: yield* server.list,
      run: (yield* Effect.flip(server.runNow(often.id)))._tag,
    };
    projects.push(...deleted);
    const back = (yield* server.list).map(({ id }) => id);
    yield* TestClock.adjust("10 minutes");
    const early = sent.length;
    yield* TestClock.adjust("1 hour");
    yield* asked(2);
    expect(first?.begun?.place).toMatchObject({ projectId: own.projectId });
    expect(meanwhile).toEqual({ sent: 1, listed: [], run: "AutomationGone" });
    expect(new Set(back)).toEqual(new Set([often.id, once.id]));
    expect(early).toBe(1);
    expect((yield* server.runs(often.id)).map(({ state }) => state)).toEqual(["Started", "Started"]);
    expect(yield* server.runs(once.id)).toEqual([]);
  }),
);

it.effect("belongs to a project: the one said, that of its thread, or a new one that is called as it is", () =>
  Effect.gen(function* () {
    const { server, own, thread, projects, make } = yield* desk;
    const other = yield* thread();
    const alone = yield* make({ projectId: null, title: "Morning review" });
    const same = yield* make({ projectId: other.projectId, destination: within(own) });
    const nowhere = yield* Effect.flip(make({ projectId: ProjectId.make("nowhere") }));
    const change = saved(own, { projectId: null, title: "Evening review" });
    const newId = crypto.randomUUID();
    const moved = [yield* server.save(same.id, change, null, newId), yield* server.save(same.id, change, null, newId)];
    expect(projects.find(({ id }) => id === alone.projectId)?.name).toBe("Morning review");
    expect(same.projectId).toBe(own.projectId);
    expect(nowhere).toMatchObject({ _tag: "NotFound", entity: "Project" });
    // Sent twice, it is one new project all the same.
    expect(moved.map(({ projectId }) => projectId)).toEqual([newId, newId]);
    expect(projects.filter(({ name }) => name === "Evening review")).toHaveLength(1);
  }),
);

it.effect("is turned off and on without a word about the rest, which an agent may have changed since", () =>
  Effect.gen(function* () {
    const { server, own, make, sent, store } = yield* desk;
    const { id } = yield* make({ trigger: HOURLY });
    yield* server.save(id, saved(own, { trigger: HOURLY, title: "Look twice", prompt: "What is newer?" }), null);
    const off = yield* server.turn(id, false);
    yield* TestClock.adjust("3 hours");
    const ran = sent.length;
    const on = yield* server.turn(id, true);
    const over = yield* make({ trigger: { _tag: "Once", at: NOON + 4 * HOUR }, isOn: false });
    yield* TestClock.adjust("2 hours");
    const late = yield* Effect.flip(server.turn(over.id, true));
    const gone = yield* Effect.flip(Effect.andThen(server.remove(over.id), server.turn(over.id, true)));
    const said = { title: "Look twice", prompt: "What is newer?" };
    expect(off).toMatchObject({ ...said, isOn: false, nextAt: null });
    expect(ran).toBe(0);
    expect(on).toMatchObject({ ...said, isOn: true, nextAt: NOON + 4 * HOUR });
    // As when it is saved: it would never run.
    expect(late).toMatchObject({ _tag: "Rejected", detail: "This time has passed" });
    expect(gone).toMatchObject({ _tag: "AutomationGone" });
    expect(yield* store.get(over.id)).toBeUndefined();
  }),
);

it.effect("keeps to its times when only something else of it is changed", () =>
  Effect.gen(function* () {
    const { server, own, make } = yield* desk;
    const { id } = yield* make({ trigger: HOURLY });
    yield* TestClock.adjust("20 minutes");
    const same = yield* server.save(id, saved(own, { trigger: HOURLY, title: "Look twice" }), null);
    const other = yield* server.save(id, saved(own, { trigger: { _tag: "Every", minutes: 30 } }), null);
    expect(same.nextAt).toBe(NOON + HOUR);
    expect(other.nextAt).toBe(NOON + 50 * MINUTE);
  }),
);

it.effect("has its thread wait for one that comes once, and tells that from one that comes again", () =>
  Effect.gen(function* () {
    const { own, make, waitsOf } = yield* desk;
    const at = NOON + HOUR;
    const destination = within(own);
    yield* make({ title: "Look again", trigger: { _tag: "Once", at }, destination });
    yield* make({ title: "Each hour", trigger: HOURLY, destination });
    yield* make({ title: "When asked", destination });
    yield* make({ title: "Off", trigger: HOURLY, destination, isOn: false });
    yield* make({ title: "Off, for requests", destination, isOn: false });
    yield* make({ title: "Elsewhere", trigger: { _tag: "Once", at } });
    const all = (yield* waitsOf(own)).map(({ name, kind, at: next }) => [name, kind, next]);
    expect(new Set(all)).toEqual(
      new Set([
        ["Look again", "work", at],
        ["Each hour", "repeats", at],
        ["When asked", "repeats", undefined],
      ]),
    );
  }),
);

it.effect(
  "says that a project isn't done while one is planned there, wherever it writes, and no longer once it is off",
  () =>
    Effect.gen(function* () {
      const { server, make, outcomes, own } = yield* desk;
      yield* make({ title: "Off", trigger: HOURLY, isOn: false });
      const before = yield* outcomes;
      const { id } = yield* make({ title: "Each hour", trigger: HOURLY });
      const planned = yield* outcomes;
      yield* server.turn(id, false);
      expect({ before, planned, after: yield* outcomes }).toEqual({
        before: [],
        planned: [{ _tag: "NotYet", projectId: own.projectId, because: "Each hour is planned", isPlanned: true }],
        after: [],
      });
    }),
);

it.effect("says why it could not run, and goes on with the next time", () =>
  Effect.gen(function* () {
    const { server, make, asked, loft } = yield* desk;
    const { id } = yield* make({ trigger: HOURLY });
    loft.problem = new Rejected({ reason: { _tag: "Invalid" }, detail: "The model is turned off" });
    const failed = yield* server.runNow(id);
    const [kept] = yield* server.list;
    loft.problem = undefined;
    yield* asked(1);
    expect(failed).toMatchObject({ state: "Failed", threadId: null, detail: "The model is turned off" });
    expect(kept).toMatchObject({ nextAt: NOON + HOUR, lastRun: { state: "Failed" } });
    expect((yield* server.runs(id)).map(({ state }) => state)).toEqual(["Started", "Failed"]);
  }),
);

it.effect("runs once for one press of the button, also if that is sent again", () =>
  Effect.gen(function* () {
    const { server, own, make, sent } = yield* desk;
    const { id } = yield* make({ destination: NEW_THREAD });
    const newId = crypto.randomUUID();
    const both = [yield* server.runNow(id, newId), yield* server.runNow(id, newId)];
    const others = [yield* server.runNow(id), yield* server.runNow(id)];
    expect(both[0]?.state).toBe("Started");
    expect(both[1]).toEqual(both[0]);
    expect(new Set([...both, ...others].map((run) => run.id)).size).toBe(3);
    expect(sent).toHaveLength(3);
    // Beside the others of its project, and in none of its own.
    expect(sent[0]?.begun?.place).toEqual({ projectId: own.projectId });
  }),
);

it.effect("is made once by one call of an agent, however often that runs", () =>
  Effect.gen(function* () {
    const { server, own } = yield* desk;
    const by = { threadId: own.id, callId: CallId.make("call") };
    const both = [yield* server.create(saved(own), null, { by }), yield* server.create(saved(own), null, { by })];
    expect(both[1]?.id).toBe(both[0]?.id);
    expect(yield* server.list).toMatchObject([{ madeBy: own.id }]);
  }),
);

it.effect("refuses what could never run", () =>
  Effect.gen(function* () {
    const { server, own, thread, make } = yield* desk;
    const pilot = yield* thread({ parent: { threadId: own.id, callId: CallId.make("call") } });
    const refused = yield* Effect.forEach(
      [
        { trigger: { _tag: "Once", at: NOON - 1000 } },
        { trigger: { _tag: "Cron", expression: "0 0 30 2 *", timeZone: "UTC" } },
        { trigger: { _tag: "Request", proof: { _tag: "Token", header: "x" }, filters: [] } },
        { destination: within(pilot) },
      ] satisfies ReadonlyArray<Partial<SaveAutomation>>,
      (more) => Effect.map(Effect.flip(make(more)), (error) => ("detail" in error ? error.detail : error._tag)),
    );
    expect(refused).toEqual([
      "This time has passed",
      "There is no such time",
      "Requests cannot prove anything without a secret",
      "A subagent is done with its answer, so nothing can be sent to it",
    ]);
    // There is no transaction here to take the third one back.
    expect((yield* server.list).filter(({ trigger }) => trigger._tag !== "Request")).toEqual([]);
  }),
);

it.effect("is scheduled by an agent for itself or for new threads, which asks, and ends only its own", () =>
  Effect.gen(function* () {
    const { server, own, make, use, intended } = yield* desk;
    const later = { title: "Later", message: "Look again", in_minutes: 60 };
    const daily = { title: "Daily", message: "Report", cron: "0 9 * * *", time_zone: "UTC", new_thread: true };
    const asks = [
      yield* intended(own, "automation__schedule", later),
      yield* intended(own, "automation__schedule", daily),
    ].flat();
    const here = yield* use(own, "automation__schedule", later);
    const elsewhere = yield* use(own, "automation__schedule", daily);
    const persons = yield* make({ destination: within(own) });
    const made = (yield* server.list).filter(({ madeBy }) => madeBy === own.id);
    const mine = made.find(({ title }) => title === "Later");
    const both = yield* use(own, "automation__schedule", { ...later, every_minutes: 1 });
    const not = yield* use(own, "automation__end_schedule", { schedule: persons.id });
    const listed = yield* use(own, "automation__list_schedules");
    const ended = yield* use(own, "automation__end_schedule", { schedule: mine?.id });
    expect(asks).toEqual([
      { target: "this-thread", detail: "Later: once, in 60 minutes\n\nLook again" },
      { target: "new-thread", detail: "Daily: at 0 9 * * * in UTC\n\nReport" },
    ]);
    expect(here.text).toContain("end your turn");
    expect(elsewhere.text).not.toContain("end your turn");
    expect(mine).toMatchObject({ trigger: { _tag: "Once", at: NOON + HOUR }, destination: within(own) });
    expect(made.find(({ title }) => title === "Daily")).toMatchObject({
      // Each time in a project of its own, inside the one that it was scheduled in.
      projectId: own.projectId,
      destination: { _tag: "NewProject", model: own.model },
      trigger: { _tag: "Cron", timeZone: "UTC" },
    });
    expect(both).toMatchObject({ isError: true, text: expect.stringContaining("Say one of") });
    expect(not).toMatchObject({ isError: true, text: expect.stringContaining("You have scheduled no") });
    expect([listed, ended].map(({ isError }) => isError)).toEqual([false, false]);
    expect(listed.text.split("\n")).toHaveLength(3);
    expect(new Set((yield* server.list).map(({ title }) => title))).toEqual(new Set(["Daily", "Look around"]));
  }),
);

it.effect("is offered to agents, but to no subagent, which nothing could wake later", () =>
  Effect.gen(function* () {
    const { own, thread, hasTool } = yield* desk;
    const pilot = yield* thread({ parent: { threadId: own.id, callId: CallId.make("call") } });
    expect(yield* Effect.forEach([own, pilot], (one) => hasTool(one, "automation__schedule"))).toEqual([true, false]);
  }),
);

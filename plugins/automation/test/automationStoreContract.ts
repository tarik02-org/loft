import { expect, layer } from "@effect/vitest";
import { CallId } from "@loft/domain/CallId";
import { ModelId } from "@loft/domain/Model";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import type { AutomationId } from "../src/Automation.ts";
import { AutomationStore } from "../src/server/AutomationStore.ts";
import type { MadeIn, WriteAutomation } from "../src/server/AutomationStore.ts";

/** What automations are about, wherever that is kept, and the clock by which they grow old. */
export class AutomationGround extends Context.Service<
  AutomationGround,
  {
    readonly thread: Effect.Effect<{ readonly id: ThreadId; readonly projectId: ProjectId }>;
    readonly now: Effect.Effect<number>;
    /** All that is there is older by so much. */
    readonly passes: (time: Duration.Input) => Effect.Effect<unknown>;
  }
>()("@loft/plugin-automation/test/AutomationGround") {}

const passes = (time: Duration.Input) => Effect.flatMap(AutomationGround, (ground) => ground.passes(time));
const HOUR = 3_600_000;

/** One that is on, in a project of its own, and goes on in a thread of that. */
export const added = Effect.fnUntraced(function* (more: Partial<WriteAutomation> = {}, callId?: string) {
  const store = yield* AutomationStore;
  const { id: threadId, projectId } = yield* Effect.flatMap(AutomationGround, ({ thread }) => thread);
  const by: MadeIn | undefined = callId === undefined ? undefined : { threadId, callId: CallId.make(callId) };
  const id = yield* store.add(
    {
      projectId,
      title: "Tides",
      prompt: "Look at the tides",
      trigger: { _tag: "Every", minutes: 5 },
      destination: { _tag: "Thread", threadId },
      isOn: true,
      nextAt: null,
      standing: null,
      ...more,
    },
    by,
  );
  return { id, threadId, projectId, by };
});
const all = Effect.flatMap(AutomationStore, (store) => store.list);
const mine =
  (ids: ReadonlyArray<AutomationId>) =>
  (found: ReadonlyArray<AutomationId>): ReadonlyArray<AutomationId> =>
    found.filter((id) => ids.includes(id));

/** What every store of automations does. */
export const automationStoreContract = <E>(stored: Layer.Layer<AutomationStore | AutomationGround, E>): void => {
  layer(stored)("a store of automations", (it) => {
    it.effect("has those that write to a thread go where that goes, and no others", () =>
      Effect.gen(function* () {
        const store = yield* AutomationStore;
        const [its, other] = [yield* added(), yield* added()];
        const begins = { _tag: "NewThread", model: ModelId.make("demo/echo"), effort: null } as const;
        const beside = yield* added({ projectId: its.projectId, destination: begins });
        const { projectId: to } = yield* Effect.flatMap(AutomationGround, ({ thread }) => thread);
        yield* store.follow([its.threadId], to);
        const places = yield* Effect.forEach([its.id, other.id, beside.id], (id) =>
          Effect.map(store.get(id), (one) => one?.projectId),
        );
        expect(places).toEqual([to, other.projectId, its.projectId]);
      }),
    );

    it.effect("counts what one missed since the first time, until it was told or somebody turned it off", () =>
      Effect.gen(function* () {
        const store = yield* AutomationStore;
        const now = yield* Effect.flatMap(AutomationGround, (ground) => ground.now);
        const [one, other] = [yield* added(), yield* added()];
        const missed = Effect.map(store.missed, mine([one.id, other.id]));
        const before = yield* missed;
        yield* store.miss(one.id, now - HOUR, 1);
        yield* store.miss(one.id, now, 1);
        // One that only did not look has missed nothing yet that is known.
        yield* store.miss(other.id, now, 0);
        const counted = yield* Effect.forEach([one.id, other.id], (id) =>
          Effect.map(store.get(id), (found) => found?.missed),
        );
        const both = yield* missed;
        yield* store.forgetMissed(one.id);
        const told = yield* missed;
        yield* store.turn(other.id, false, null);
        expect({ before, both: new Set(both), told }).toEqual({
          before: [],
          both: new Set([one.id, other.id]),
          told: [other.id],
        });
        expect(counted).toEqual([
          { count: 2, since: now - HOUR },
          { count: 0, since: now },
        ]);
        expect(yield* missed).toEqual([]);
        expect((yield* store.get(one.id))?.missed).toBeNull();
      }),
    );

    it.effect("has them by what they are known by, the newest first", () =>
      Effect.gen(function* () {
        const store = yield* AutomationStore;
        const first = yield* added({}, "call-1");
        yield* passes("1 second");
        const second = yield* added({ title: "Waves" });
        const one = yield* Effect.flatMap(store.get(first.id), Effect.fromNullishOr);
        expect(mine([first.id, second.id])((yield* all).map(({ id }) => id))).toEqual([second.id, first.id]);
        expect(one).toMatchObject({ title: "Tides", madeBy: first.threadId, lastRun: null, problem: null });
        expect((yield* store.withKey(one.hookKey))?.id).toBe(first.id);
        expect(yield* store.madeIn({ threadId: first.threadId, callId: CallId.make("call-1") })).toBe(first.id);
        expect(yield* store.madeIn({ threadId: first.threadId, callId: CallId.make("call-2") })).toBeUndefined();
        expect(yield* store.countIn([first.projectId])).toEqual([{ projectId: first.projectId, count: 1 }]);
        yield* store.remove(first.id);
        expect(yield* store.get(first.id)).toBeUndefined();
      }),
    );

    it.effect("knows who asked for one, and since when it holds, also by the thread that it began", () =>
      Effect.gen(function* () {
        const store = yield* AutomationStore;
        const { id: began, projectId } = yield* Effect.flatMap(AutomationGround, ({ thread }) => thread);
        const isNew = { destination: { _tag: "NewThread", model: ModelId.make("demo/echo"), effort: null } } as const;
        const byAgent = yield* added(isNew, "call-1");
        const byPerson = yield* added();
        yield* store.addRun(byAgent.id, "at:1", { state: "Started", threadId: began });
        yield* store.addRun(byPerson.id, "at:1", { state: "Started", threadId: byPerson.threadId });
        const made = yield* store.askedFor({ id: byPerson.id });
        yield* passes("1 hour");
        const since = Effect.map(store.askedFor({ id: byPerson.id }), (asked) => asked?.saidAt ?? 0);
        const old = yield* since;
        yield* store.turn(byPerson.id, false, null);
        const off = yield* since;
        yield* store.turn(byPerson.id, true, null);
        const on = yield* since;
        yield* passes("1 hour");
        yield* store.change(byPerson.id, {
          projectId,
          title: "Tides",
          prompt: "Look",
          trigger: { _tag: "Every", minutes: 5 },
          destination: { _tag: "Thread", threadId: byPerson.threadId },
          isOn: true,
          nextAt: null,
          standing: null,
        });
        expect(made?.madeIn).toBeNull();
        expect([off, on > old, (yield* since) >= on]).toEqual([old, true, true]);
        expect(yield* store.askedFor({ began })).toMatchObject({ madeIn: byAgent.by });
        // It went on in a thread that was there, and so has not begun that.
        expect(yield* store.askedFor({ began: byPerson.threadId })).toBeUndefined();
        expect(yield* store.askedFor({ id: "none" })).toBeUndefined();
      }),
    );

    it.effect("says which are due, the first one first, and none that is off", () =>
      Effect.gen(function* () {
        const store = yield* AutomationStore;
        const now = Math.floor(yield* Effect.flatMap(AutomationGround, (ground) => ground.now));
        const late = yield* added({ nextAt: now - 1000 });
        const later = yield* added({ nextAt: now - 5000 });
        const off = yield* added({ nextAt: now - 9000, isOn: false });
        const next = yield* added({ nextAt: now + HOUR });
        const ids = [late.id, later.id, off.id, next.id];
        expect(mine(ids)(yield* store.due(now))).toEqual([later.id, late.id]);
        expect((yield* store.get(off.id))?.nextAt).toBeNull();
        expect(yield* store.nextAfter(now + HOUR - 1)).toBe(now + HOUR);
        yield* store.setNext(late.id, null);
        yield* store.turn(later.id, false, null);
        expect(mine(ids)(yield* store.due(now))).toEqual([]);
      }),
    );

    it.effect("writes a run down once for what it is for, and forgets it after a month", () =>
      Effect.gen(function* () {
        const store = yield* AutomationStore;
        const { id, threadId } = yield* added();
        const isAdded = [
          yield* store.addRun(id, "at:1", { state: "Started", threadId }),
          yield* store.addRun(id, "at:1", { state: "Failed", detail: "Once more" }),
        ];
        yield* passes("2 hours");
        yield* store.addRun(id, "at:2", { state: "Skipped", detail: "Too late" });
        const runs = yield* store.runs(id);
        expect(isAdded).toEqual([true, false]);
        expect(runs).toMatchObject([
          { state: "Skipped", detail: "Too late", threadId: null },
          { state: "Started", detail: null, threadId },
        ]);
        expect((yield* store.get(id))?.lastRun?.id).toBe(runs[0]?.id);
        expect((yield* store.run(id, "at:1"))?.id).toBe(runs[1]?.id);
        expect([yield* store.countLately(id, "at:"), yield* store.countLately(id, "came:")]).toEqual([1, 0]);
        yield* passes("31 days");
        yield* store.addRun(id, "at:3", { state: "Started", threadId });
        expect(yield* store.runs(id)).toHaveLength(1);
      }),
    );

    it.effect("counts requests that were turned away, until that is forgotten", () =>
      Effect.gen(function* () {
        const store = yield* AutomationStore;
        const { id } = yield* added();
        const refused = Effect.map(store.get(id), (one) => one?.refused);
        yield* store.addRefused(id, { unproven: 2, tooMany: 0, at: 1000 });
        yield* store.addRefused(id, { unproven: 1, tooMany: 4, at: 2000 });
        expect(yield* refused).toEqual({ unproven: 3, tooMany: 4, at: 2000 });
        yield* store.forgetRefused(id);
        expect(yield* refused).toBeNull();
      }),
    );

    it.effect("keeps what proves requests, sealed", () =>
      Effect.gen(function* () {
        const store = yield* AutomationStore;
        const { id } = yield* added();
        const sealed = new Uint8Array([1, 2, 3]);
        yield* store.setSecret(id, sealed);
        const kept = [...((yield* store.secret(id)) ?? [])];
        expect(kept).toEqual([1, 2, 3]);
        expect((yield* store.get(id))?.hasSecret).toBe(true);
        expect((yield* store.sealed).some(({ name }) => name === id)).toBe(true);
        yield* store.setSecret(id, null);
        expect(yield* store.secret(id)).toBeNull();
      }),
    );

    it.effect("changes what is said of one, and nothing of what became of it", () =>
      Effect.gen(function* () {
        const store = yield* AutomationStore;
        const { id, threadId, projectId } = yield* added({}, "call-3");
        yield* store.addRun(id, "at:1", { state: "Started", threadId });
        yield* store.change(id, {
          projectId,
          title: "Waves",
          prompt: "Look at the waves",
          trigger: { _tag: "Comes", source: "sea/search", wanted: { query: "high" }, minutes: 5 },
          destination: { _tag: "Thread", threadId },
          isOn: true,
          nextAt: 5000,
          standing: null,
        });
        expect(yield* store.get(id)).toMatchObject({
          title: "Waves",
          trigger: { _tag: "Comes", wanted: { query: "high" } },
          nextAt: 5000,
          madeBy: threadId,
          lastRun: { state: "Started" },
        });
      }),
    );

    it.effect("knows what is there, what one look has missed, and nothing of what is gone", () =>
      Effect.gen(function* () {
        const store = yield* AutomationStore;
        const { id } = yield* added();
        const known = Effect.map(store.things(id), (things) => Object.fromEntries(things));
        yield* store.setProblem(id, "The sea did not answer");
        yield* store.beginLooking(id, ["one", "two", "three"]);
        expect((yield* store.get(id))?.problem).toBeNull();
        yield* store.noteLook(id, { there: ["one", "four"], missing: ["two", "three"], gone: [] });
        expect(yield* known).toEqual({ one: false, two: true, three: true, four: false });
        yield* store.noteLook(id, { there: ["two"], missing: ["one"], gone: ["three"] });
        expect(yield* known).toEqual({ one: true, two: false, four: false });
        yield* store.beginLooking(id, []);
        expect(yield* known).toEqual({});
        yield* store.setProblem(id, "The sea did not answer");
        expect((yield* store.get(id))?.problem).toBe("The sea did not answer");
      }),
    );
  });
};

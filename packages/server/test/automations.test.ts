// @module-tag database
import { ask } from "@loft/database/Store";
import { ModelId } from "@loft/domain/Model";
import { stays, waitForSome } from "@loft/domain/testing/waiting";
import type { Automation, SaveAutomation, Trigger } from "@loft/plugin-automation/Automation";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { History } from "../src/history/History.ts";
import { LAST } from "../src/history/paging.ts";
import { pending, ThreadInbox } from "../src/history/ThreadInbox.ts";
import { ThreadStore } from "../src/history/ThreadStore.ts";
import { Threads } from "../src/threads/Threads.ts";
import { Projects } from "../src/projects/Projects.ts";
import { environment, start, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer } from "./support/loft/loftTest.ts";
import { make as makeFile, texts, untilMade } from "./support/plain.ts";
import { automate, automating, WITH_AUTOMATIONS } from "./support/kits/automationKit.ts";
import { atOnce } from "./support/atOnce.ts";
import { itemsOf, projectIn } from "./support/threads.ts";

const options = { plugins: WITH_AUTOMATIONS };

const NEW_PROJECT = {
  _tag: "NewProject",
  environmentIds: [],
  model: ModelId.make("demo/echo"),
  effort: null,
} as const;
const REQUEST: Trigger = { _tag: "Request", proof: null, filters: [] };
/** Late enough to be stored before it. */
const soon = (): Trigger => ({ _tag: "Once", at: Date.now() + 2000 });

const saved = (more: Partial<SaveAutomation> = {}): SaveAutomation => ({
  projectId: null,
  title: "Look around",
  prompt: "What is new?",
  trigger: REQUEST,
  destination: NEW_PROJECT,
  isOn: true,
  ...more,
});
const make = Effect.fnUntraced(function* (more?: Partial<SaveAutomation>) {
  return yield* automate(saved(more));
});
const runsOf = Effect.fnUntraced(function* ({ id }: Pick<Automation, "id">) {
  return yield* (yield* automating).runs(id);
});
const firstRun = (automation: Automation) =>
  waitForSome("a run of the automation")(Effect.map(runsOf(automation), ([one]) => one));
/** All that was said in a thread, once its agent answered so often. */
const answered = Effect.fnUntraced(function* (id: Thread.ThreadId | null | undefined, count = 1) {
  const threads = yield* Threads;
  const known = yield* Effect.fromNullishOr(id);
  return yield* waitForSome("the answers in the thread it runs in")(
    Effect.gen(function* () {
      const items = yield* itemsOf(known);
      const answers = items.filter(({ content }) => content._tag === "Assistant");
      return (yield* threads.get(known)).state === "idle" && answers.length >= count ? items : undefined;
    }),
  );
});
/** As if it had been due at this time. */
const setDue = Effect.fnUntraced(function* ({ id }: Automation, at: number) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE plugin_automation.automations SET next_at = to_timestamp(${at}::float8 / 1000) WHERE id = ${id}`;
});

/** After each test, whatever became of it. */
const tidied = Effect.ensuring(
  Effect.orDie(
    onServer(
      Effect.gen(function* () {
        const { list, remove } = yield* automating;
        yield* Effect.forEach(yield* list, ({ id }) => remove(id), { discard: true });
      }),
    ),
  ),
);

const isMissed = (text: string) => text.includes("“Look around”: was due at");

// All else is in `plugins/automation/test`, without a server. Here are the ways through all of Loft, and what only a database
// shows: a row that cannot be read, and two at the same moment.
layer(LoftThatStops(options), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("starts a thread at its time, with its project and machine, and only once", () =>
    onServer(
      Effect.gen(function* () {
        const { id: zoneId } = yield* zone;
        const machine = yield* environment(zoneId);
        const parent = yield* projectIn(zoneId, { name: "site" });
        const destination = { ...NEW_PROJECT, environmentIds: [machine.id], level: "ask" } as const;
        const automation = yield* make({ projectId: parent.id, trigger: soon(), destination });
        const { state, threadId } = yield* firstRun(automation);
        const items = yield* answered(threadId);
        const started = yield* (yield* Threads).get(yield* Effect.fromNullishOr(threadId));
        const project = yield* (yield* Projects).get(started.projectId);
        const runs = yield* runsOf(automation).pipe(stays(({ length }) => length === 1));
        const [after] = yield* (yield* automating).list;
        const seen = { state, items, started, project, parent, machine, after, runs };
        expect(seen.state).toBe("Started");
        expect(seen.started).toMatchObject({ title: "Look around", level: "ask" });
        expect(seen.items[0]?.content).toMatchObject({ _tag: "User", text: "What is new?", from: "automation" });
        expect(seen.project).toMatchObject({ parentId: seen.parent.id, environmentIds: [seen.machine.id] });
        expect(seen.runs).toHaveLength(1);
        expect(seen.after).toMatchObject({ nextAt: null, lastRun: { state: "Started" } });
      }),
    ).pipe(tidied),
  );

  it.effect(
    "does not begin in a settled project, and tells its thread what it missed once somebody opens that again",
    () =>
      onServer(
        Effect.gen(function* () {
          const { id, projectId } = yield* thread();
          const { update, get } = yield* Projects;
          yield* update(projectId, { settled: true });
          const automations = yield* automating;
          const made = yield* make({ trigger: soon(), destination: { _tag: "Thread", threadId: id } });
          yield* waitForSome("it to be missed")(
            Effect.map(automations.list, (all) => all.find((one) => one.id === made.id && one.paused?.missed === 1)),
          );
          const before = yield* itemsOf(id);
          expect((yield* get(projectId)).settled).toBe(true);
          yield* update(projectId, { settled: false });
          const items = yield* answered(id, 2);
          expect(texts(before)).not.toContain("What is new?");
          expect(texts(items).join("\n")).toContain("“Look around”: was due at");
          // It stays open, as the person has said.
          expect((yield* get(projectId)).settled).not.toBe(true);
        }),
      ).pipe(tidied),
  );

  it.effect("tells what was missed in the turn that a person begins in a settled project", () =>
    onServer(
      Effect.gen(function* () {
        const env = yield* environment((yield* zone).id);
        const { id, projectId } = yield* thread([env]);
        yield* (yield* Projects).update(projectId, { settled: true });
        const automations = yield* automating;
        const made = yield* make({ trigger: soon(), destination: { _tag: "Thread", threadId: id } });
        yield* waitForSome("it to be missed")(
          Effect.map(automations.list, (all) => all.find((one) => one.id === made.id && one.paused?.missed === 1)),
        );
        const file = `${env.cwd}/go`;
        yield* start(id, `$ ${untilMade(file)}`);
        yield* waitForSome("what was missed")(
          Effect.gen(function* () {
            const waiting = (yield* pending(yield* ThreadInbox, id)).map(({ message }) =>
              message._tag === "User" ? message.text : "",
            );
            return [...waiting, ...texts(yield* itemsOf(id))].some(isMissed) ? true : undefined;
          }),
        );
        yield* makeFile(file);
        yield* answered(id, 2);
        const history = yield* History;
        const { turns } = yield* history.turns(yield* history.branch(id), { size: LAST });
        const last = turns.findLast(({ items }) => texts(items).some((text) => text.startsWith("$ while")));
        expect(texts(last?.items ?? []).some(isMissed)).toBe(true);
      }),
    ).pipe(tidied),
  );

  it.effect("runs what is due after one that cannot be read, and that one too once it can be", () =>
    onServer(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const automations = yield* automating;
        const every: Trigger = { _tag: "Every", minutes: 60 };
        const [bad, good, other] = [
          yield* make({ trigger: every }),
          yield* make({ trigger: every }),
          yield* make({ trigger: every, isOn: false }),
        ];
        const setTrigger = (trigger: string) =>
          sql`UPDATE plugin_automation.automations SET trigger = ${trigger}::text::jsonb WHERE id = ${bad.id}`;
        yield* setTrigger('{"_tag":"Never"}');
        yield* setDue(bad, Date.now() - 2000);
        yield* setDue(good, Date.now() - 1000);
        // Has it look what is due.
        yield* automations.turn(other.id, true);
        const ran = yield* firstRun(good);
        const listed = (yield* automations.list).map(({ id }) => id);
        const before = yield* runsOf(bad);
        yield* setTrigger(JSON.stringify(every));
        yield* automations.turn(other.id, false);
        const seen = { bad: bad.id, good: good.id, ran, listed, before, after: yield* firstRun(bad) };
        expect(seen.ran.state).toBe("Started");
        expect(seen.listed).toContain(seen.good);
        expect(seen.listed).not.toContain(seen.bad);
        expect(seen.before).toEqual([]);
        expect(seen.after.state).toBe("Started");
      }),
    ).pipe(tidied),
  );

  it.effect("runs once for one press of the button, also if that comes twice at once", () =>
    onServer(
      Effect.gen(function* () {
        const automation = yield* make();
        const before = (yield* ask((yield* ThreadStore).list)).length;
        const press = (yield* automating).runNow(automation.id, globalThis.crypto.randomUUID());
        const both = yield* atOnce(press, press, "plugin_automation");
        const begun = (yield* ask((yield* ThreadStore).list)).length - before;
        expect(both[0].state).toBe("Started");
        expect(both[1]).toEqual(both[0]);
        expect(begun).toBe(1);
      }),
    ).pipe(tidied),
  );
});

// @module-tag database
import { ask, rows } from "@loft/database/Store";
import { CallId } from "@loft/domain/CallId";
import { BranchId } from "@loft/domain/Thread";
import { ModelId } from "@loft/domain/Model";
import { usagePlugin } from "@loft/plugin-usage/server/plugin";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { acquireLease } from "../src/agent/threadLease.ts";
import { EngineSessions } from "../src/engines/EngineSessions.ts";
import { SideModels } from "../src/asking/SideModels.ts";
import { History } from "../src/history/History.ts";
import { pending, ThreadInbox } from "../src/history/ThreadInbox.ts";
import { Profiles } from "../src/profiles/Profiles.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Resumes } from "../src/threads/Resumes.ts";
import { Threads } from "../src/threads/Threads.ts";
import { automate, automating, WITH_AUTOMATIONS } from "./support/kits/automationKit.ts";
import { atOnce } from "./support/atOnce.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { profile } from "./support/kits/modelKit.ts";
import { send, sessionOf, writes, written } from "./support/kits/writtenThreads.ts";
import type { Written } from "./support/kits/writtenThreads.ts";

// What each thing that is done writes of `threads`, `thread_inbox` and the project, whoever writes it, and that all of it is
// written or nothing. `written` says how the rows were before.

type Act = (thread: Written) => Effect.Effect<unknown, unknown, SqlClient.SqlClient | History>;
type Seen = Effect.Success<ReturnType<typeof writes>>;

const NOTHING: Seen = { thread: {}, project: {}, inbox: [], added: [] };
/** What it does to a thread that its agent is to work now. */
const AT_WORK = { state: "running", updated_at: "a time", resume_at: null };
const OPENED = { snoozed_until: null, settled: null };
const waits = (message: string, key: string | null = null) => ({ message, key, held: false });

const only = (thread: Seen["thread"], project: Seen["project"] = {}): Seen => ({ ...NOTHING, thread, project });
const waiting: Act = ({ id }) => send(id, "waits");

/** Does each of these with a thread of its own, after what has to be so before. */
const seenOf = (all: Readonly<Record<string, readonly [Act, before?: Act]>>) =>
  Effect.gen(function* () {
    const found: Record<string, Seen> = {};
    for (const [name, [act, before]] of Object.entries(all)) {
      const thread = yield* written;
      yield* before?.(thread) ?? Effect.void;
      found[name] = yield* writes(thread, act(thread));
    }
    return found;
  });

const planSession = Effect.fnUntraced(function* (
  sessions: EngineSessions["Service"],
  threads: Threads["Service"],
  { id }: Written,
) {
  const lease = yield* acquireLease(id, crypto.randomUUID());
  return yield* sessions.plan(yield* threads.get(id), () => Effect.void, lease.check);
}, Effect.scoped);

const ASK = { _tag: "Visit", from: "tests", message: "Look", url: "https://example.com" } as const;

/** All tables that something here writes to. What the server keeps of itself is not among them. */
const TABLES = [
  "threads",
  "thread_inbox",
  "branches",
  "turns",
  "items",
  "projects",
  "profiles",
  "engine_sessions",
  "requests",
  "plugin_automation.automations",
  "plugin_automation.automation_runs",
  "plugin_usage.by_quarter",
  "plugin_usage.counted",
];
const everything = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* Effect.forEach(TABLES, (table) =>
    Effect.map(sql`SELECT to_jsonb(o)::text AS row FROM ${sql(table)} o ORDER BY 1`, (all) => [table, all] as const),
  );
});

/** How often something came to write where it may not. No transaction takes back what a sequence has counted. */
const broken = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql`SELECT CASE WHEN is_called THEN last_value ELSE 0 END::integer AS times FROM broken`.pipe(
    rows(Schema.Struct({ times: Schema.Int })),
  );
  return row?.times ?? 0;
});

/** Whether it came to write there and failed at that, and what it left behind. */
const failingAt = Effect.fnUntraced(function* <A, E, R>(
  [operation, table]: readonly ["INSERT" | "UPDATE", string],
  effect: Effect.Effect<A, E, R>,
) {
  const sql = yield* SqlClient.SqlClient;
  const before = yield* everything;
  const brokenBefore = yield* broken;
  const exit = yield* Effect.acquireUseRelease(
    sql`
      CREATE TRIGGER breaking BEFORE ${sql.literal(operation)} ON ${sql(table)} FOR EACH ROW EXECUTE FUNCTION breaking()
    `,
    () => Effect.exit(effect),
    () => Effect.orDie(sql`DROP TRIGGER breaking ON ${sql(table)}`),
  );
  const after = yield* everything;
  return {
    failed: exit._tag === "Failure",
    cameThere: (yield* broken) > brokenBefore,
    left: after.flatMap(([name, all], index) =>
      JSON.stringify(all) === JSON.stringify(before[index]?.[1]) ? [] : [name],
    ),
  };
});

const PLUGINS = [...WITH_AUTOMATIONS, usagePlugin];

layer(LoftTest({ plugins: PLUGINS }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("has a message, its thread and its project written together", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const inbox = yield* ThreadInbox;
      const report = (thread: Written) =>
        threads.enqueue(thread.id, {
          source: "subagent",
          report: { threadId: thread.id, title: "helper", state: "done", text: "found" },
          key: "report:1",
        });
      const seen = yield* seenOf({
        "a person's": [({ id }) => threads.enqueue(id, { source: "user", text: "hello" })],
        "an automation's": [({ id }) => threads.enqueue(id, { source: "automation", text: "again", ceiling: null })],
        // One at rest is written to by who wakes it, once it may be.
        "of events, while it works": [
          ({ id }) => threads.enqueue(id, { source: "event", happenings: [], ceiling: null, key: "wake:1" }),
          ({ id }) => threads.setState(id, "running"),
        ],
        "a subagent's": [report],
        "one that came before": [report, report],
        "in the place of another": [
          ({ id }) => threads.edit(id, { position: 1, message: { text: "two", attachmentIds: [] } }),
          waiting,
        ],
        "to go on": [({ id }) => threads.goOn(id)],
        "to go on, with one that waited": [
          ({ id }) => threads.goOn(id),
          ({ id }) => Effect.andThen(send(id, "waits"), ask(inbox.hold(id))),
        ],
      });

      const person = { touched_at: "a time", reopened_at: "a time", ...OPENED };
      const thread = { ...AT_WORK, closed_at: null };
      const byPerson = { ...thread, reopened_at: "a time" };
      expect(seen).toEqual({
        "a person's": { thread: byPerson, project: person, inbox: [], added: [waits("User")] },
        "an automation's": { thread, project: OPENED, inbox: [], added: [waits("User")] },
        "of events, while it works": {
          ...NOTHING,
          thread: { updated_at: "a time", closed_at: null },
          added: [waits("Wake", "wake:1")],
        },
        // Its agent has waited for that, so a project that a person had settled is back.
        "a subagent's": { thread, project: { settled: null }, inbox: [], added: [waits("Report", "report:1")] },
        "one that came before": NOTHING,
        // What waited comes behind it.
        "in the place of another": {
          thread: byPerson,
          project: person,
          inbox: [{ seq: "a later number" }],
          added: [waits("User")],
        },
        // It stays settled: there is nothing that somebody has to see.
        "to go on": { thread: AT_WORK, project: {}, inbox: [], added: [waits("Restart")] },
        "to go on, with one that waited": { thread: AT_WORK, project: {}, inbox: [{ held: false }], added: [] },
      });
    }),
  );

  it.effect("writes of a thread only what is changed of it", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const resumes = yield* Resumes;
      const running: Act = ({ id }) => threads.setState(id, "running");
      const seen = yield* seenOf({
        title: [({ id }) => threads.update(id, { title: "Tides" })],
        unread: [({ id }) => threads.update(id, { unread: true })],
        effort: [({ id }) => threads.update(id, { effort: "low" })],
        model: [({ id }) => threads.update(id, { model: ModelId.make("demo/other") })],
        handover: [({ id }) => threads.update(id, { handover: { way: "one/way", options: { deep: true } } })],
        "no handover": [({ id }) => threads.update(id, { handover: null })],
        close: [({ id }) => threads.update(id, { settled: true })],
        open: [({ id }) => threads.update(id, { settled: false })],
        "its agent works": [running],
        "its agent has ended": [({ id }) => threads.setState(id, "idle"), running],
        "its agent rests": [({ id }) => threads.rest(id, "idle"), running],
        "its agent has more to do": [
          ({ id }) => threads.rest(id, "idle"),
          (thread) => Effect.andThen(running(thread), send(thread.id, "waits")),
        ],
        "no resume": [({ id }) => resumes.cancel(id)],
      });
      const plain = { handover: null, handover_options: null };
      const ended = { state: "idle", updated_at: "a time", unread: true };
      expect(seen).toEqual({
        // The project is called as its first thread.
        title: only({ title: "Tides" }, { name: "Tides" }),
        unread: only({ unread: true }),
        effort: only({ effort: "low", ...plain }),
        model: only({ model: ModelId.make("demo/other"), resume_at: null, ...plain }),
        handover: only({ handover: "one/way", handover_options: { deep: true } }),
        "no handover": only(plain),
        close: only({ resume_at: null }),
        open: only({ closed_at: null, is_kept_open: true, reopened_at: "a time" }, { settled: null }),
        "its agent works": only(AT_WORK),
        "its agent has ended": only(ended),
        "its agent rests": only(ended),
        "its agent has more to do": NOTHING,
        "no resume": only({ resume_at: null }),
      });
    }),
  );

  it.effect("writes of the messages that wait only what becomes of them", () =>
    Effect.gen(function* () {
      const history = yield* History;
      const inbox = yield* ThreadInbox;
      const seen = yield* seenOf({
        held: [({ id }) => ask(inbox.hold(id)), waiting],
        delivered: [
          ({ id }) =>
            Effect.flatMap(pending(inbox, id), (all) => Effect.forEach(all, (one) => ask(inbox.setDelivered(one.id)))),
          waiting,
        ],
        withheld: [({ id }) => ask(inbox.withhold(id, "report:1"))],
        taken: [
          ({ id }) =>
            Effect.gen(function* () {
              const [message] = yield* pending(inbox, id);
              yield* history.record(yield* sessionOf(id), [
                { _tag: "Taken", messageId: message?.id ?? "", nativeId: "asked again" },
              ]);
            }),
          waiting,
        ],
      });
      expect(seen).toEqual({
        held: { ...NOTHING, inbox: [{ held: true }] },
        delivered: { ...NOTHING, inbox: [{ delivered_at: "a time" }] },
        withheld: { ...NOTHING, added: [{ message: null, key: "report:1", held: false }] },
        taken: { ...NOTHING, thread: { last_position: 3 }, inbox: [{ delivered_at: "a time", position: 3 }] },
      });
    }),
  );

  it.effect("has others write only what is theirs of a thread", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const [threads, history, projects] = [yield* Threads, yield* History, yield* Projects];
      const [profiles, requests, sideModels] = [yield* Profiles, yield* Requests, yield* SideModels];
      const sessions = yield* EngineSessions;
      const saved = yield* profile({ model: ModelId.make("demo/echo") });
      const withProfile: Act = ({ id }) => sql`UPDATE threads SET profile_id = ${saved.id} WHERE id = ${id}`;
      const seen = yield* seenOf({
        "the history": [({ id }) => history.note(id, { _tag: "Environment", name: "nimbus", attached: true })],
        "a profile": [() => profiles.update(saved.id, { ...saved, effort: "low" }), withProfile],
        "a profile with another model": [
          () => profiles.update(saved.id, { ...saved, model: ModelId.make("demo/other") }),
          withProfile,
        ],
        "a project that is settled": [({ projectId }) => projects.update(projectId, { settled: true })],
        "a question": [
          ({ id }) =>
            Effect.gen(function* () {
              const asking = yield* Effect.forkChild(
                requests.ask({ threadId: id, callId: CallId.make("call"), key: "one", ask: ASK }),
              );
              yield* requests.ofThread(id).pipe(waitUntil("the question", (open) => open.length > 0));
              yield* Fiber.interrupt(asking);
            }),
        ],
        "a model that is asked beside it": [
          ({ id }) =>
            sideModels.ask({
              of: { threadId: id },
              task: { name: "tides/model", title: "Tides" },
              model: ModelId.make("demo/echo"),
              instructions: "",
              text: "hello",
            }),
        ],
        "a handover": [(thread) => planSession(sessions, threads, thread)],
      });
      expect(seen).toEqual({
        "the history": only({ last_position: 3 }),
        "a profile": only({ effort: "low", setup: expect.anything() }),
        "a profile with another model": only({
          model: ModelId.make("demo/other"),
          resume_at: null,
          setup: expect.anything(),
        }),
        "a project that is settled": only({ resume_at: null }),
        "a question": only({ closed_at: null }),
        "a model that is asked beside it": only({ side_used: { "demo/echo": expect.anything() } }),
        "a handover": only({ last_position: 3, handover: null, handover_options: null }),
      });
    }),
  );

  it.effect("opens the thread that started a subagent too, when that has a question", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const requests = yield* Requests;
      const { id } = yield* written;
      const child = yield* threads.createChild({
        parentId: id,
        callId: CallId.make("call"),
        title: "helper",
        task: "help",
      });
      yield* threads.update(child.id, { settled: true });
      const asking = yield* Effect.forkChild(
        requests.ask({ threadId: child.id, callId: CallId.make("ask"), key: "one", ask: ASK }),
      );
      yield* requests.ofThread(id).pipe(waitUntil("the question", (open) => open.length > 0));
      yield* Fiber.interrupt(asking);
      const closed = yield* Effect.forEach([id, child.id], (one) =>
        Effect.map(threads.get(one), ({ closedAt }) => closedAt),
      );
      expect(closed).toEqual([null, null]);
    }),
  );

  it.effect("leaves nothing behind when it fails in the middle", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE SEQUENCE broken`;
      yield* sql`
        CREATE FUNCTION breaking() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN PERFORM nextval('broken'); RAISE EXCEPTION 'broken'; END
        $$
      `;
      const [threads, history, profiles] = [yield* Threads, yield* History, yield* Profiles];
      const [requests, sideModels] = [yield* Requests, yield* SideModels];
      const [sessions, automations] = [yield* EngineSessions, yield* automating];
      const { id, projectId } = yield* written;
      const messageId = yield* send(id, "waits");
      const session = yield* sessionOf(id);

      const edited = yield* written;
      yield* threads.edit(edited.id, { position: 1, message: { text: "two", attachmentIds: [] } });
      yield* threads.setState(edited.id, "idle");
      const [other] = yield* sql<{ id: string }>`
        SELECT id::text FROM branches WHERE thread_id = ${edited.id} AND NOT is_current
      `;

      const { id: _own, ...saved } = yield* profile({ model: ModelId.make("demo/echo") });
      const ofProfile = yield* written;
      yield* sql`UPDATE threads SET profile_id = ${_own} WHERE id = ${ofProfile.id}`;
      const automation = yield* automate({
        projectId,
        title: "Look",
        prompt: "What is new?",
        trigger: { _tag: "Request", proof: null, filters: [] },
        destination: { _tag: "Thread", threadId: id },
        isOn: true,
      });

      const start = threads.start("user", {
        place: { parentId: null, environmentIds: [] },
        model: ModelId.make("demo/echo"),
        effort: null,
        message: { text: "hello", attachmentIds: [] },
      });
      const child = threads.createChild({
        parentId: id,
        callId: CallId.make("call"),
        title: "t",
        task: "help",
      });
      const record = history.record(session, [
        { _tag: "Taken", messageId, nativeId: "asked again" },
        {
          _tag: "Item",
          nativeId: "said again",
          content: { _tag: "Assistant", text: "Two.", thinking: "", toolCalls: [], error: null },
        },
        { _tag: "Ended", state: "done" },
      ]);
      const handOver = planSession(sessions, threads, ofProfile);
      const seen = {
        message: yield* failingAt(["UPDATE", "projects"], threads.enqueue(id, { source: "user", text: "hello" })),
        start: yield* failingAt(["INSERT", "thread_inbox"], start),
        child: yield* failingAt(["INSERT", "thread_inbox"], child),
        fork: yield* failingAt(["INSERT", "branches"], threads.fork(id)),
        edit: yield* failingAt(
          ["INSERT", "thread_inbox"],
          threads.edit(id, { position: 1, message: { text: "two", attachmentIds: [] } }),
        ),
        choose: yield* failingAt(["UPDATE", "threads"], threads.choose(edited.id, BranchId.make(other?.id ?? ""))),
        goOn: yield* failingAt(["INSERT", "thread_inbox"], threads.goOn(ofProfile.id)),
        record: yield* failingAt(["UPDATE", "threads"], record),
        profile: yield* failingAt(
          ["UPDATE", "threads"],
          profiles.update(_own, { ...saved, model: ModelId.make("demo/other") }),
        ),
        question: yield* failingAt(
          ["UPDATE", "threads"],
          requests.ask({ threadId: id, callId: CallId.make("call"), key: "one", ask: ASK }),
        ),
        side: yield* failingAt(
          ["INSERT", "plugin_usage.by_quarter"],
          sideModels.ask({
            of: { threadId: id },
            task: { name: "tides/model", title: "Tides" },
            model: ModelId.make("demo/echo"),
            instructions: "",
            text: "hello",
          }),
        ),
        automation: yield* failingAt(
          ["INSERT", "plugin_automation.automation_runs"],
          automations.runNow(automation.id),
        ),
        handover: yield* failingAt(["INSERT", "engine_sessions"], handOver),
      };
      const whole = { failed: true, cameThere: true, left: [] };
      expect(seen).toEqual(Object.fromEntries(Object.keys(seen).map((name) => [name, whole])));
    }),
  );

  it.effect("has what comes at once for a thread come one after another", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const history = yield* History;
      const hello = { source: "user", text: "hello" } as const;

      const { id: asked } = yield* written;
      yield* threads.setState(asked, "running");
      const [, mayRest] = yield* atOnce(threads.enqueue(asked, hello), threads.rest(asked, "idle"));

      const { id: rested } = yield* written;
      yield* threads.setState(rested, "running");
      const [hasRested] = yield* atOnce(threads.rest(rested, "idle"), threads.enqueue(rested, hello));

      const { id: going } = yield* written;
      yield* atOnce(threads.goOn(going), threads.goOn(going));

      const { id: noted } = yield* written;
      const note = (name: string) => history.note(noted, { _tag: "Environment", name, attached: true });
      yield* atOnce(note("nimbus"), note("cirrus"));
      const seen = {
        asked: { mayRest, state: (yield* threads.get(asked)).state },
        rested: { hasRested, state: (yield* threads.get(rested)).state },
        going: (yield* pending(yield* ThreadInbox, going)).map(({ message }) => message._tag),
        noted: (yield* history.itemsAfter(noted, 2)).map(({ position, content }) => [
          position,
          content._tag === "Environment" ? content.name : content._tag,
        ]),
      };
      expect(seen).toEqual({
        // The message is not left lying there by an agent that thinks it is done.
        asked: { mayRest: false, state: "running" },
        rested: { hasRested: true, state: "running" },
        going: ["Restart"],
        noted: [
          [3, "nimbus"],
          [4, "cirrus"],
        ],
      });
    }),
  );
});

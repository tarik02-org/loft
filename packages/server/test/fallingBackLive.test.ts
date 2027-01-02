// @module-tag database
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EngineId } from "@loft/domain/Engine";
import { ProviderName } from "@loft/domain/Provider";
import type { OwnModel } from "@loft/domain/Provider";
import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import { claudePlugin } from "@loft/plugin-claude/server/plugin";
import { findProgram, hasProgram } from "@loft/plugin-claude/testing/hasProgram";
import { makeStandIn } from "@loft/plugin-claude/testing/standIn";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { installedPlugins } from "./support/installed.ts";
import { ProviderHealth } from "../src/providers/ProviderHealth.ts";
import { Providers } from "../src/providers/Providers.ts";
import { Threads } from "../src/threads/Threads.ts";
import { call, reportsIn } from "./support/plain.ts";
import { quiet, start, say, thread } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { CLAUDE, turnOnClaude } from "./support/kits/claude.ts";
import { PI, profile, provide, startWith } from "./support/kits/modelKit.ts";
import { TITLE } from "./support/fakes/modelApis.ts";
import { configure } from "./support/saidSettings.ts";

const HOUR = 3_600_000;
const OPUS = "claude-opus-5-6";
const limit = (resetsAt: number) => ({
  status: 429,
  body: JSON.stringify({ error: { message: "No more for now", resets_at: resetsAt / 1000 } }),
});
const USED_UP = {
  status: 400,
  body: '{"type":"error","error":{"type":"invalid_request_error","message":"You\'re out of extra usage."}}',
};

const get = (id: Thread.ThreadId) => Effect.flatMap(Threads, (threads) => threads.get(id));
const kindsOf = (items: ReadonlyArray<Thread.Item>) => items.map(({ content }) => content._tag);
/** As if its time was over. */
const later = (id: Thread.ThreadId) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`UPDATE threads SET instead_of = jsonb_set(instead_of, '{until}', '0') WHERE id = ${id}::uuid`,
  );
/** Two providers of the same model, and a project in which the second comes after the first. */
const twoProviders = Effect.fnUntraced(function* (own: OwnModel = {}) {
  const [first, second] = [yield* provide({ [OPUS]: own }), yield* provide({ [OPUS]: own })];
  const { id: parent, projectId } = yield* thread();
  const engines = { Claude: { engine: PI, providers: [first.name, second.name] as const } };
  yield* configure(projectId, { settings: { engines, failover: { waitMinutes: 0 } } });
  return { first, second, projectId, parent };
});

// That an agent goes on so with all that it has done. What comes next, and when it goes back, is in `fallingBack.test.ts`.
layer(LoftThatStops(), { excludeTestServices: true, timeout: "2 minutes" })((it) => {
  it.effect("keeps heavy and cheap profiles on their own targets in one project", () =>
    onServer(
      Effect.gen(function* () {
        const { projectId } = yield* thread();
        const models = { heavy: {}, cheap: {} };
        const first = yield* provide(models);
        const second = yield* provide(models);
        const third = yield* provide(models);
        const shared = yield* provide({ spare: {} });
        const backup = yield* profile({ model: shared.model("spare") });
        yield* configure(projectId, { settings: { failover: { profiles: [backup.id] } } });
        first.apis.closing = { after: 0, ...limit(Date.now() + HOUR) };
        second.apis.closing = { after: 0, ...limit(Date.now() + HOUR) };
        third.apis.callsNothing = true;
        shared.apis.callsNothing = true;

        for (const model of ["heavy", "cheap"]) {
          const pool = yield* profile({
            name: model,
            model: first.model(model),
            targets: [second.model(model), third.model(model)],
          });
          const { id } = yield* startWith({ profile: pool.id }, "ship", { projectId });
          expect(yield* get(id)).toMatchObject({ state: "idle", model: third.model(model), profile: { id: pool.id } });
        }
        expect(second.apis.asked.map(({ model }) => model)).toEqual(["heavy", "cheap"]);
        expect(shared.apis.asked).toHaveLength(0);
      }),
    ),
  );

  it.effect("balances new threads and keeps their routes across turns and 503 and 429 switches", () =>
    onServer(
      Effect.gen(function* () {
        const { first, second, projectId } = yield* twoProviders();
        const third = yield* provide({ [OPUS]: {} });
        for (const provider of [first, second, third]) {
          provider.apis.callsNothing = true;
        }
        const pool = yield* profile({
          model: first.model(OPUS),
          targets: [second.model(OPUS), third.model(OPUS)],
          strategy: "balance",
        });
        const begin = startWith({ profile: pool.id }, "ship", { projectId });
        const a = yield* begin;
        const b = yield* begin;
        expect([a.model, b.model]).toEqual([first.model(OPUS), second.model(OPUS)]);
        yield* say(a.id, "next");
        expect(first.apis.asked).toHaveLength(2);

        first.apis.closing = { after: 0, status: 503, body: '{"error":{"message":"Unavailable"}}' };
        second.apis.closing = { after: 0, ...limit(Date.now() + HOUR) };
        yield* say(a.id, "again");
        expect(yield* get(a.id)).toMatchObject({ state: "idle", model: third.model(OPUS), profile: { id: pool.id } });
        expect((yield* begin).model).toBe(third.model(OPUS));
        yield* (yield* ProviderHealth).reset({ provider: first.name, model: first.model(OPUS) });
        yield* say(a.id, "still here");
        expect(third.apis.asked).toHaveLength(3);
      }),
    ),
  );

  it.effect("retries a disconnect twice, keeps the backup and skips the cooling model in another thread", () =>
    onServer(
      Effect.gen(function* () {
        const { first, second, projectId } = yield* twoProviders();
        const backup = yield* profile({ model: second.model(OPUS) });
        yield* configure(projectId, { settings: { failover: { profiles: [backup.id] } } });
        first.apis.closing = { after: 0, status: 503, body: '{"error":{"message":"Unavailable"}}' };
        second.apis.callsNothing = true;
        const { id } = yield* startWith(first.model(OPUS), "ship", { projectId });
        expect(first.apis.asked).toHaveLength(3);
        expect(yield* get(id)).toMatchObject({ state: "idle", profile: { id: backup.id } });
        yield* say(id, "next");
        const other = yield* startWith(first.model(OPUS), "boat", { projectId });
        expect(yield* get(other.id)).toMatchObject({ state: "idle", profile: { id: backup.id } });
        expect(second.apis.asked).toHaveLength(3);
        expect(first.apis.asked).toHaveLength(3);
      }),
    ),
  );

  it.effect("holds the message until reset if an account is broken and no backup can run", () =>
    onServer(
      Effect.gen(function* () {
        const api = yield* provide({ [OPUS]: {} });
        api.apis.callsNothing = true;
        api.apis.failing.push({ status: 401, body: '{"error":{"message":"Unauthorized"}}' });
        const model = api.model(OPUS);
        yield* startWith(model);
        const { id } = yield* startWith(model, "ship");
        expect(yield* get(id)).toMatchObject({ state: "failed", held: 1 });
        expect(api.apis.asked).toHaveLength(1);
        yield* (yield* ProviderHealth).reset({ provider: api.name, model: null });
        yield* say(id, "go on");
        expect(yield* get(id)).toMatchObject({ state: "idle" });
        expect(api.apis.asked.at(-1)?.text).toContain("ship");
      }),
    ),
  );

  it.effect("stops at the cap and says which profiles failed and why", () =>
    onServer(
      Effect.gen(function* () {
        const { first, second, projectId, parent } = yield* twoProviders();
        const third = yield* provide({ [OPUS]: {} });
        const a = yield* profile({ model: first.model(OPUS) });
        const b = yield* profile({ model: second.model(OPUS) });
        const c = yield* profile({ model: third.model(OPUS) });
        yield* configure(projectId, { settings: { failover: { profiles: [b.id, c.id], maxFailoversPerTurn: 1 } } });
        first.apis.closing = { after: 0, ...limit(Date.now() + HOUR) };
        second.apis.closing = { after: 0, status: 401, body: '{"error":{"message":"Unauthorized"}}' };
        yield* start(parent, call("delegate", { title: "ship", task: "ship", profile: a.name }));
        const [report] = reportsIn(yield* quiet(parent, 1));
        expect(report).toMatchObject({
          state: "failed",
          text: expect.stringContaining(`${a.name}: rate limit → ${b.name}: auth`),
        });
        expect(third.apis.asked).toHaveLength(0);
      }),
    ),
  );

  it.effect("goes on with the next provider after some steps, and back once the limit is over", () =>
    onServer(
      Effect.gen(function* () {
        const { first, second, projectId } = yield* twoProviders();
        const resetsAt = Math.ceil(Date.now() / 1000) * 1000 + 3 * HOUR;
        first.apis.closing = { after: 5, ...limit(resetsAt) };
        second.apis.callsNothing = true;
        const { id, items } = yield* startWith(first.model(OPUS), "LOOP", { projectId });
        // All that was done is there, and nobody had to do anything.
        const kinds = kindsOf(items);
        expect(kinds.filter((kind) => kind === "ToolResult")).toHaveLength(5);
        expect(kinds.slice(-4)).toEqual(["Assistant", "Choice", "Restart", "Assistant"]);
        expect(items.at(-4)?.content).toMatchObject({ isUnable: true, limit: { resetsAt } });
        expect(items.at(-2)?.content).toMatchObject({ insteadOf: first.model(OPUS) });
        // It says until when, so nobody tries again before that.
        expect(first.apis.asked).toHaveLength(6);
        expect(second.apis.asked).toHaveLength(1);
        expect(yield* get(id)).toMatchObject({
          state: "idle",
          model: second.model(OPUS),
          insteadOf: { model: first.model(OPUS), why: expect.stringContaining("No more"), until: resetsAt + 60_000 },
        });

        // It stays there until then.
        yield* say(id, "and now");
        expect(second.apis.asked).toHaveLength(2);
        delete first.apis.closing;
        first.apis.callsNothing = true;
        const before = first.apis.asked.length;
        yield* later(id);
        yield* (yield* ProviderHealth).reset({ provider: first.name, model: first.model(OPUS) });
        yield* say(id, "and then");
        const back = yield* get(id);
        expect(back.model).toBe(first.model(OPUS));
        expect(back.insteadOf).toBeUndefined();
        expect(first.apis.asked.length - before).toBe(1);
      }),
    ),
  );

  it.effect("gives a thread its better title also where the first request was already for the next one", () =>
    onServer(
      Effect.gen(function* () {
        const price = { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 };
        const { first, second, projectId } = yield* twoProviders({ window: 200_000, price });
        first.apis.closing = { after: 0, ...USED_UP };
        const threads = yield* Threads;
        const { id } = yield* threads.start("user", {
          place: { projectId },
          model: first.model(OPUS),
          effort: null,
          message: { text: "when is it high at the pier", attachmentIds: [] },
        });
        yield* (yield* AgentRunner).wake(id);
        yield* get(id).pipe(waitUntil("a better title", ({ title }) => title === TITLE));
        // For the title and for the answer, whichever comes first.
        const asked = Effect.sync(() => second.apis.asked.length);
        yield* asked.pipe(waitUntil("both questions", (count) => count === 2));
      }),
    ),
  );

  it.effect.skipIf(!hasProgram)("does the same on Claude Agent", () =>
    Effect.gen(function* () {
      const [api, other] = [yield* makeStandIn(), yield* makeStandIn()];
      const program = yield* Effect.provide(findProgram, NodeServices.layer);
      yield* restart({
        plugins: [...installedPlugins, claudePlugin],
        variables: { LOFT_CLAUDE_PROGRAM: program },
      });
      yield* onServer(
        Effect.gen(function* () {
          yield* turnOnClaude(api.url);
          const name = ProviderName.make("standin-too");
          const key = { _tag: "New", value: "k" } as const;
          yield* (yield* Providers).save(name, {
            baseUrl: other.url,
            protocol: null,
            key,
            headers: [],
            offersAll: true,
          });
          const { projectId } = yield* thread();
          const engines = { Claude: { engine: EngineId.make("claude"), providers: ["standin", name] as const } };
          yield* configure(projectId, { settings: { engines } });
          api.closing.at = {
            after: 5,
            refusal: { status: 401, type: "authentication_error", message: "No such key" },
          };
          const steps = Array.from({ length: 9 }, () => "$ true").join("\nthen ");
          const { id, items } = yield* startWith(CLAUDE.model, steps, { projectId });
          const kinds = kindsOf(items);
          expect(kinds.filter((kind) => kind === "ToolResult").length).toBeGreaterThanOrEqual(3);
          expect(kinds.slice(-4)).toEqual(["Failure", "Choice", "Restart", "Assistant"]);
          expect(yield* get(id)).toMatchObject({
            state: "idle",
            engine: "claude",
            model: `${name}/${OPUS}`,
            insteadOf: { model: CLAUDE.model },
          });
        }),
      );
    }),
  );
});

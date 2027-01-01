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
import { Providers } from "../src/providers/Providers.ts";
import { Threads } from "../src/threads/Threads.ts";
import { say, thread } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { CLAUDE, turnOnClaude } from "./support/kits/claude.ts";
import { PI, provide, startWith } from "./support/kits/modelKit.ts";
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
  const { projectId } = yield* thread();
  const engines = { Claude: { engine: PI, providers: [first.name, second.name] as const } };
  yield* configure(projectId, { settings: { engines } });
  return { first, second, projectId };
});

// That an agent goes on so with all that it has done. What comes next, and when it goes back, is in `fallingBack.test.ts`.
layer(LoftThatStops(), { excludeTestServices: true, timeout: "2 minutes" })((it) => {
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

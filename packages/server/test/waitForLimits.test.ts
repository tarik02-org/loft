// @module-tag database
import { waitUntil } from "@loft/domain/testing/waiting";
import type * as Thread from "@loft/domain/Thread";
import * as Iso from "@loft/utils/Iso";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Threads } from "../src/threads/Threads.ts";
import { Waiting } from "../src/threads/Waiting.ts";
import { profile, provide } from "./support/kits/modelKit.ts";
import { quiet, say, start, thread } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, reportsIn, resultOf } from "./support/plain.ts";
import { configure } from "./support/saidSettings.ts";
import { childrenOf, itemsOf, linkTo } from "./support/threads.ts";

const HOUR = 3_600_000;
const limit = (resetsAt: number) => ({
  status: 429,
  body: JSON.stringify({ error: { message: "No more for now", resets_at: resetsAt / 1000 } }),
});

const waitingIn = (id: Thread.ThreadId) =>
  Effect.flatMap(Threads, ({ get }) => get(id)).pipe(
    waitUntil("the wait for the limit", ({ pendingFailover }) => pendingFailover !== undefined),
    Effect.flatMap(({ pendingFailover }) => Effect.fromNullishOr(pendingFailover)),
  );

/** A subagent whose model is at its limit for days, with nothing to take its place. */
const heldUp = Effect.gen(function* () {
  const resetsAt = Math.ceil(Date.now() / 1000) * 1000 + 60 * HOUR;
  const { apis, model, name } = yield* provide({ opus: {} });
  const own = yield* profile({ model: model("opus") });
  apis.failing.push(limit(resetsAt));
  apis.callsNothing = true;
  const parent = yield* thread();
  yield* start(parent.id, call("delegate", { title: "ship", task: "ship", profile: own.name }));
  const [child] = yield* childrenOf(parent.id).pipe(waitUntil("the subagent", (all) => all.length > 0));
  const { id } = yield* Effect.fromNullishOr(child);
  return { id, parent: parent.id, pending: yield* waitingIn(id), resetsAt, apis, model: model("opus"), name };
});

layer(LoftThatStops(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("waits for days through a restart without a request, then goes on with what it had", () =>
    Effect.gen(function* () {
      const { id, parent, pending, resetsAt, apis, model, name } = yield* onServer(heldUp);
      expect(pending).toMatchObject({ phase: "waiting", model, until: resetsAt + 60_000, reason: "rate_limit" });
      yield* restart();
      yield* onServer(
        Effect.gen(function* () {
          const threads = yield* Threads;
          expect(yield* threads.get(id)).toMatchObject({ state: "running", pendingFailover: pending });
          expect(apis.asked).toHaveLength(1);
          yield* threads.resetHealth({ provider: name, model });
          const reports = yield* quiet(parent, 1);
          expect(reportsIn(reports).at(-1)).toMatchObject({ state: "done" });
          expect(apis.asked[1]?.text).toContain("ship");
        }),
      );
    }),
  );

  it.effect("tells a parent whose subagent was stopped before it had its task", () =>
    onServer(
      Effect.gen(function* () {
        const { parent, id, model, name, apis } = yield* heldUp;
        const other = yield* profile({ model });
        // The model is known to be paused, so this one has nothing of its task yet.
        yield* start(parent, call("delegate", { title: "boat", task: "boat", profile: other.name }));
        const second = yield* childrenOf(parent).pipe(
          waitUntil("the other subagent", (all) => all.length > 1),
          Effect.flatMap((all) => Effect.fromNullishOr(all.find((one) => one.id !== id))),
        );
        expect(yield* waitingIn(second.id)).toMatchObject({ blocked: true });
        const runner = yield* AgentRunner;
        yield* runner.stop(second.id);
        const answers = yield* Effect.map(itemsOf(parent), reportsIn).pipe(
          waitUntil("the end of the stopped one", (all) =>
            all.some((one) => one.threadId === second.id && one.state !== "waiting"),
          ),
        );
        expect(answers.find((one) => one.threadId === second.id && one.state !== "waiting")).toMatchObject({
          state: "stopped",
          text: "It was stopped before it began.",
        });
        expect(apis.asked).toHaveLength(1);
        yield* (yield* Threads).resetHealth({ provider: name, model });
      }),
    ),
  );

  it.effect(
    "tells its parent also where the person has it wait during the countdown, and when it reads a message",
    () =>
      onServer(
        Effect.gen(function* () {
          const resetsAt = Math.ceil(Date.now() / 1000) * 1000 + 60 * HOUR;
          const [first, second] = [yield* provide({ opus: {} }), yield* provide({ opus: {} })];
          const own = yield* profile({ model: first.model("opus"), targets: [second.model("opus")] });
          first.apis.failing.push(limit(resetsAt));
          const parent = yield* thread();
          yield* configure(parent.projectId, { settings: { failover: { waitMinutes: 0, delaySeconds: 600 } } });
          yield* start(parent.id, call("delegate", { title: "ship", task: "ship", profile: own.name }));
          const [child] = yield* childrenOf(parent.id).pipe(waitUntil("the subagent", (all) => all.length > 0));
          const { id } = yield* Effect.fromNullishOr(child);
          const pending = yield* waitingIn(id);
          expect(pending.phase).toBe("countdown");
          yield* (yield* Threads).decideFailover(id, pending.id, "wait");
          const told = yield* Effect.map(itemsOf(parent.id), reportsIn).pipe(
            waitUntil("a word of the wait", (all) => all.length > 0),
          );
          expect(told).toMatchObject([{ threadId: id, state: "waiting" }]);

          const sent = resultOf(yield* say(parent.id, call("tell_thread", { thread: linkTo(id), message: "hurry" })));
          expect(sent?.text).toContain(`reads this after that, from ${Iso.minute(resetsAt + 60_000)} UTC on`);
        }),
      ),
  );

  it.effect("tells its parent once what it waits for and until when, and whoever looks at it", () =>
    onServer(
      Effect.gen(function* () {
        const { id, parent, resetsAt, model } = yield* heldUp;
        const until = `${Iso.minute(resetsAt + 60_000)} UTC`;
        const told = yield* Effect.map(itemsOf(parent), reportsIn).pipe(
          waitUntil("a word of the wait", (all) => all.length > 0),
        );
        expect(told).toHaveLength(1);
        expect(told[0]).toMatchObject({ threadId: id, state: "waiting", text: expect.stringContaining(model) });
        expect(told[0]?.text).toContain(until);

        expect(yield* (yield* Waiting).of(id)).toMatchObject([{ _tag: "Limit", model, at: resetsAt + 60_000 }]);
        const looked = resultOf(yield* say(parent, call("read_mention", { link: linkTo(id) })));
        expect(looked?.text).toContain(`Waits for "${model} to answer again", at ${until}.`);
      }),
    ),
  );
});

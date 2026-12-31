// @module-tag database
import type { ThreadId } from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import { layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { AgentSessions } from "../src/agent/AgentSessions.ts";
import { Stopping } from "../src/site/Stopping.ts";
import { Threads } from "../src/threads/Threads.ts";
import { environment, start, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, startAnother } from "./support/loft/loftTest.ts";
import { linesIn, make, untilMade } from "./support/plain.ts";

class Second extends Context.Service<Second, Effect.Success<ReturnType<typeof startAnother>>>()("test/Second") {}

/** Of all servers in this process. */
const counted = Effect.map(Metric.snapshot, (metrics) =>
  metrics.flatMap((one) => (one.id === "loft.runs.active" && one.type === "Gauge" ? [one.state.value] : [])).at(0),
);
const isCounted = (count: number) =>
  counted.pipe(waitUntil(`${count} threads at work in the metric`, (value) => value === count));

const wake = (id: ThreadId) => Effect.flatMap(AgentRunner, (runner) => runner.wake(id));

/** A thread whose agent waits for a command, until the file is made. */
const busy = Effect.gen(function* () {
  const at = yield* environment((yield* zone).id);
  const { id } = yield* thread([at]);
  yield* start(id, `$ echo >> ${at.cwd}/log; ${untilMade(`${at.cwd}/go`)}; echo over`);
  yield* linesIn(`${at.cwd}/log`, 1);
  return { id, go: `${at.cwd}/go` };
});

const atRest = (id: ThreadId) =>
  Effect.flatMap(Threads, (threads) =>
    threads.get(id).pipe(waitUntil(`thread ${id} at rest`, ({ state }) => state !== "running")),
  );

// Only whole servers hand a thread over, and only their runs wait for each other.
layer(Layer.provideMerge(Layer.effect(Second, startAnother()), LoftThatStops()), {
  excludeTestServices: true,
  timeout: "1 minute",
})((it) => {
  it.effect("counts each thread whose agent works once, however often it was woken and whichever server has it", () =>
    Effect.gen(function* () {
      const second = yield* Second;
      const [one, other] = yield* onServer(Effect.all([busy, busy], { concurrency: 2 }));
      yield* onServer(Effect.andThen(wake(one.id), wake(one.id)));
      yield* isCounted(2);
      yield* make(one.go);
      yield* onServer(atRest(one.id));
      yield* isCounted(1);

      yield* onServer(Effect.flatMap(Stopping, ({ begin }) => begin));
      // They wait there until the first server gives the thread away.
      yield* second.run(Effect.andThen(wake(other.id), wake(other.id)));
      yield* isCounted(1);
      yield* onServer(Effect.flatMap(AgentRunner, ({ pause }) => pause));
      yield* onServer(
        Effect.flatMap(AgentSessions, (sessions) => sessions.isElsewhere(other.id)).pipe(
          waitUntil("the thread to be at the other server", (isElsewhere) => isElsewhere),
        ),
      );
      yield* isCounted(1);
      yield* make(other.go);
      yield* second.run(atRest(other.id));
      // The first server is still there.
      yield* isCounted(0);
    }),
  );
});

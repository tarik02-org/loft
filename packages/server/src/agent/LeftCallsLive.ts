import { asked, orDieAway } from "@loft/database/Store";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { History } from "../history/History.ts";
import { ThreadWakes } from "../threads/ThreadWakes.ts";
import { makeBenches } from "./callBench.ts";
import type { BenchesOptions } from "./callBench.ts";
import { GoingCalls } from "./GoingCalls.ts";
import { endCall } from "./heldCall.ts";
import type { Ending, HeldCall } from "./heldCall.ts";
import { LeftCalls } from "./LeftCalls.ts";
import { LeftCallStore } from "./LeftCallStore.ts";
import { makeLeftCallTool } from "./leftCallTool.ts";
import { LiveThreads } from "./LiveThreads.ts";

const endAll = (all: ReadonlyArray<HeldCall>, ending: Ending) =>
  Effect.forEach(all, (one) => endCall(one, ending), { concurrency: "unbounded", discard: true });

export const makeLeftCalls = Effect.fn("makeLeftCalls")(function* (options: BenchesOptions) {
  const store = yield* LeftCallStore;
  const history = yield* History;
  const going = yield* GoingCalls;

  const makeBench = yield* makeBenches(options);
  const toolFor = yield* makeLeftCallTool(options);

  const unknown = Effect.map(
    orDieAway(asked(store.running)),
    (running) =>
      new Set(
        running.flatMap(({ threadId, callId }) => (going.find(threadId, callId) !== undefined ? [] : [threadId])),
      ),
  );

  // Those that go on as this is called: what is taken over from another server until it runs goes on.
  const endAllInCalls: LeftCalls["Service"]["endAll"] = (id, ending) => endAll(going.of(id), ending);

  const endOne: LeftCalls["Service"]["endOne"] = Effect.fnUntraced(function* (id, callId, ending) {
    const one = going.find(id, callId);
    if (one !== undefined) {
      yield* endCall(one, ending);
    }
    return one !== undefined;
  });

  const endStrays: LeftCalls["Service"]["endStrays"] = Effect.fnUntraced(function* (id) {
    const strays = yield* Effect.filter(going.of(id), ({ callId }) =>
      Effect.map(history.callAt(id, callId), (at) => at === undefined),
    );
    yield* endAll(strays, { _tag: "Later" });
  });

  return LeftCalls.of({ makeBench, toolFor, unknown, endAll: endAllInCalls, endOne, endStrays });
});

export const LeftCallsLive = Layer.effect(
  LeftCalls,
  Effect.gen(function* () {
    const { wake } = yield* ThreadWakes;
    const { show } = yield* LiveThreads;
    return yield* makeLeftCalls({ wake, show });
  }),
);

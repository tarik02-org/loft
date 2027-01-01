import { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Changes } from "../changes/Changes.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { StoppingLive } from "../site/Stopping.ts";
import { AgentSessions } from "./AgentSessions.ts";
import { LeftCalls } from "./LeftCalls.ts";
import { makeLeftWork } from "./leftWork.ts";

it.effect("remembers an attempt only while the epoch and inbox are unchanged", () =>
  Effect.gen(function* () {
    const one = { id: ThreadId.make("one"), epoch: "1", newest: "1", isUnfinished: true };
    const two = { ...one, id: ThreadId.make("two") };
    let left = [one, two];
    const woken: Array<ThreadId> = [];

    const { goOnForOthers } = yield* makeLeftWork({
      wake: (id) =>
        Effect.sync(() => {
          woken.push(id);
        }),
      isRunning: () => false,
      isWorking: () => false,
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.mock(Changes, { server: "here" }),
          Layer.mock(ThreadStore, { leftBehind: () => Effect.sync(() => left) }),
          Layer.mock(AgentSessions, {}),
          Layer.mock(LeftCalls, { toolFor: () => expect.unreachable(), unknown: Effect.succeed(new Set<ThreadId>()) }),
          StoppingLive,
        ),
      ),
    );

    yield* goOnForOthers;
    left = [two];
    yield* goOnForOthers;
    left = [one, two];
    yield* goOnForOthers;
    expect(woken.splice(0)).toEqual([one.id, two.id, one.id]);

    left = [];
    yield* goOnForOthers;
    left = [two];
    yield* goOnForOthers;
    left = [{ ...two, epoch: "2" }];
    yield* goOnForOthers;
    left = [{ ...two, epoch: "2", newest: "2" }];
    yield* goOnForOthers;
    expect(woken).toEqual([two.id, two.id, two.id]);
  }),
);

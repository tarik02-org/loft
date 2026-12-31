import { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { SubscriptionStoreTest } from "../src/events/SubscriptionStoreTest.ts";
import { ThreadRows, ThreadRowsTest } from "../src/history/ThreadRowsTest.ts";
import { ThreadStore } from "../src/history/ThreadStore.ts";
import { ThreadStoreTest } from "../src/history/ThreadStoreTest.ts";
import { SubscriptionGround, subscriptionStoreContract } from "./support/contracts/subscriptionStore.ts";
import { PLAIN } from "./support/plainThread.ts";

const Ground = Layer.effect(
  SubscriptionGround,
  Effect.gen(function* () {
    const [store, { next }] = [yield* ThreadStore, yield* ThreadRows];
    return {
      thread: Effect.suspend(() => {
        const projectId = ProjectId.make(`project-${next()}`);
        const thread = store.add({ ...PLAIN, title: "Tides", startedBy: null, projectId });
        return Effect.map(thread, (id) => ({ id, projectId }));
      }).pipe(Effect.orDie),
      later: (time) => TestClock.adjust(time),
    };
  }),
);

subscriptionStoreContract(
  Layer.merge(SubscriptionStoreTest, Layer.provide(Ground, ThreadStoreTest)).pipe(Layer.provide(ThreadRowsTest)),
);

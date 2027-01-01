/* oxlint-disable effecttsgo/unstable-api-usage -- Effect Cluster */
import { expect, it } from "@effect/vitest";
import * as MessageStorage from "effect/cluster/MessageStorage";
import * as RunnerAddress from "effect/cluster/RunnerAddress";
import * as RunnerHealth from "effect/cluster/RunnerHealth";
import * as Runners from "effect/cluster/Runners";
import * as RunnerStorage from "effect/cluster/RunnerStorage";
import * as Sharding from "effect/cluster/Sharding";
import * as ShardingConfig from "effect/cluster/ShardingConfig";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";

import { Contacts } from "../src/server/Contacts.ts";
import { rounds } from "../src/server/rounds.ts";

it.effect("only one server asks services whose accounts they are", () =>
  Effect.gen(function* () {
    const storage = yield* Layer.build(RunnerStorage.layerMemory);
    const asked = new Set<number>();

    for (const port of [9001, 9002]) {
      const runner = Sharding.layer.pipe(
        Layer.provide(Runners.layerNoop),
        Layer.provide([MessageStorage.layerMemory, RunnerHealth.layerNoop]),
        Layer.provide(
          ShardingConfig.layer({
            runnerAddress: Option.some(new RunnerAddress.RunnerAddress({ host: "localhost", port })),
          }),
        ),
      );
      const contacts = Layer.mock(Contacts, {
        meetMyself: Effect.sync(() => {
          asked.add(port);
        }),
        joinByAddress: Effect.void,
        forgetUnkept: Effect.void,
      });

      yield* Layer.build(rounds.pipe(Layer.provide([runner, contacts]))).pipe(Effect.provideContext(storage));
    }

    yield* TestClock.adjust("10 seconds");
    expect(asked.size).toBe(1);
  }),
);

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";

import { SecretsHere } from "../../test/support/kits/credentialsHere.ts";
import { makeChallenges } from "./challenges.ts";
import { OwnerStoreTest } from "./OwnerStoreTest.ts";

it.live("takes an answer to a challenge for a few minutes only", () =>
  Effect.gen(function* () {
    const taken = yield* Effect.gen(function* () {
      const challenges = yield* makeChallenges();
      const [soon, late] = [yield* challenges.issue(), yield* challenges.issue()];
      yield* TestClock.adjust("1 minute");
      const first = yield* challenges.redeem(soon);
      yield* TestClock.adjust("1 hour");
      return { first, second: yield* challenges.redeem(late) };
    }).pipe(Effect.provide(Layer.mergeAll(NodeCrypto.layer, OwnerStoreTest, SecretsHere, TestClock.layer())));
    expect(taken).toEqual({ first: true, second: false });
  }),
);

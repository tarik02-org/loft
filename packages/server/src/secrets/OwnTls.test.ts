import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Redacted from "effect/Redacted";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { otherThan } from "./OwnTls.ts";

const answering = (pin: string) => ({ pin, certificates: "", key: Redacted.make("") });

it.effect("tells of another key also where it has changed before anybody asked", () =>
  Effect.gen(function* () {
    const current = yield* SubscriptionRef.make(answering("first"));
    yield* SubscriptionRef.set(current, answering("second"));
    yield* otherThan(SubscriptionRef.changes(current), "first");
  }),
);

it.effect("waits for as long as it is the same", () =>
  Effect.gen(function* () {
    const current = yield* SubscriptionRef.make(answering("first"));
    const waiting = yield* Effect.forkChild(otherThan(SubscriptionRef.changes(current), "first"), {
      startImmediately: true,
    });
    yield* SubscriptionRef.set(current, answering("first"));
    yield* Effect.yieldNow;
    expect(waiting.pollUnsafe()).toBeUndefined();
    yield* SubscriptionRef.set(current, answering("second"));
    yield* Fiber.join(waiting);
  }),
);

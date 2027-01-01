/* oxlint-disable effecttsgo/unstable-api-usage -- Exercise the runner boundary. */
import { expect, it } from "@effect/vitest";
import { makeSequence, remote, remoteStream, required } from "@loft/plugin/server/Programs";
import * as Cause from "effect/Cause";
import { PersistenceError } from "effect/cluster/ClusterError";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

it.effect("interrupts and closes a stuck request without stopping the next one", () =>
  Effect.gen(function* () {
    const closed = yield* Deferred.make<void>();
    const request = yield* remote("list", Effect.never.pipe(Effect.ensuring(Deferred.succeed(closed, undefined)))).pipe(
      Effect.forkChild,
    );
    yield* TestClock.adjust("16 seconds");
    expect(yield* Effect.flip(Fiber.join(request))).toMatchObject({
      _tag: "PersistenceError",
      cause: { _tag: "TimeoutError" },
    });
    expect(yield* Deferred.isDone(closed)).toBe(true);
    expect(yield* required("list", Effect.succeed(2))).toBe(2);
  }),
);

it.effect("leaves cancellation and domain failures alone", () =>
  Effect.gen(function* () {
    const refused = { _tag: "Refused" } as const;
    expect(yield* Effect.flip(remote("create", Effect.fail(refused)))).toBe(refused);
    const fiber = yield* remote("create", Effect.never).pipe(Effect.forkChild);
    yield* Fiber.interrupt(fiber);
    const exit = yield* Fiber.await(fiber);
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true);
  }),
);

it.effect("times out only the handshake, not a quiet connected stream", () =>
  Effect.gen(function* () {
    const waiting = yield* Stream.runDrain(remoteStream("open", Stream.never)).pipe(Effect.forkChild);
    const quiet = yield* remoteStream(
      "open",
      Stream.make(1).pipe(Stream.concat(Stream.fromEffect(Effect.delay(Effect.succeed(2), "30 seconds")))),
    ).pipe(Stream.runCollect, Effect.forkChild);
    yield* TestClock.adjust("31 seconds");
    expect(yield* Effect.flip(Fiber.join(waiting))).toBeInstanceOf(PersistenceError);
    expect(yield* Fiber.join(quiet)).toEqual([1, 2]);
  }),
);

it.effect("reports only infrastructure failure once, without the envelope", () => {
  const logs: string[] = [];
  const logger = Logger.make(({ message }) => {
    logs.push(JSON.stringify(message));
  });
  return Effect.gen(function* () {
    const failure = new PersistenceError({ cause: { token: "sensitive" } });
    expect(yield* Effect.flip(remote("open", Effect.fail(failure)))).toBe(failure);
    yield* Effect.flip(remote("open", Effect.fail({ _tag: "Unavailable" })));
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("PersistenceError");
    expect(logs[0]).toContain("open");
    expect(logs[0]).not.toContain("sensitive");
  }).pipe(Effect.provideService(Logger.CurrentLoggers, new Set([logger])));
});

it.effect("keeps one result across a cancelled caller and rejects missing or stale frames", () =>
  Effect.gen(function* () {
    const send = yield* makeSequence<number, string>("lost");
    const started = yield* Deferred.make<void>();
    const finish = yield* Deferred.make<void>();
    let writes = 0;
    const write = Effect.gen(function* () {
      writes++;
      yield* Deferred.succeed(started, undefined);
      yield* Deferred.await(finish);
      return writes;
    });

    const first = yield* Effect.forkChild(send(0, write));
    yield* Deferred.await(started);
    yield* Fiber.interrupt(first);
    const retry = yield* Effect.forkChild(send(0, write));
    yield* Deferred.succeed(finish, undefined);
    expect(yield* Fiber.join(retry)).toBe(1);
    expect(yield* send(0, write)).toBe(1);
    expect(yield* Effect.flip(send(2, write))).toBe("lost");

    expect(yield* Effect.flip(send(1, Effect.fail("refused")))).toBe("refused");
    expect(yield* Effect.flip(send(1, write))).toBe("refused");
    expect(yield* Effect.flip(send(0, write))).toBe("lost");
    expect(writes).toBe(1);
  }),
);

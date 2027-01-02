import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Pull from "effect/Pull";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { RelayBudget } from "./relayBudget.ts";

/** One outstanding request per direction. Asking for the next frame acknowledges the preceding one. */
export const makeSequence = Effect.fnUntraced(function* <A, E>(lost: E) {
  const scope = yield* Effect.scope;
  const lock = yield* Semaphore.make(1);
  let last: Fiber.Fiber<A, E> | undefined;
  let next = 0;

  return Effect.fnUntraced(
    function* (sequence: number, run: Effect.Effect<A, E>) {
      if (last !== undefined && sequence === next - 1) {
        return yield* Fiber.join(last);
      }
      if (sequence !== next) {
        return yield* Effect.fail(lost);
      }
      if (last !== undefined) {
        yield* Fiber.await(last);
      }

      // Losing the RPC must not cancel an accepted write or forget which result to send again.
      const accepted = yield* Effect.uninterruptible(
        Effect.gen(function* () {
          last = yield* Effect.forkIn(run, scope);
          next++;
          return last;
        }),
      );
      return yield* Fiber.join(accepted);
    },
    Semaphore.withPermits(lock, 1),
  );
});

interface Endpoint<Out, In, E> {
  readonly output: Stream.Stream<Out, E>;
  readonly send: (frames: In) => Effect.Effect<void, E>;
}

type Batch<A> = ReadonlyArray<A> | null;

interface Sizes<Out, In> {
  readonly output: (frame: Out) => number;
  readonly input: (batch: In) => number;
}

const relay = Effect.fnUntraced(function* <Out, In, E>(
  { output, send }: Endpoint<Out, In, E>,
  lost: E,
  sizes: Sizes<Out, In>,
) {
  const scope = yield* Effect.scope;
  const budget = yield* RelayBudget;
  let release: (() => void) | undefined;
  yield* Effect.addFinalizer(() => Effect.sync(() => release?.()));
  const readOnce = yield* makeSequence<Batch<Out>, E>(lost);
  const writeOnce = yield* makeSequence<void, E>(lost);
  const pull = (yield* Stream.toPull(output)).pipe(
    Effect.tap((batch) =>
      Effect.suspend(() => {
        release = budget.reserve(batch.reduce((sum, item) => sum + sizes.output(item), 0));
        return release ? Effect.void : Effect.fail(lost);
      }),
    ),
    Pull.catchDone(() => Effect.succeed(null)),
  );
  let pending: Fiber.Fiber<Batch<Out>, E> | undefined;

  // A quiet stream must answer the RPC before its deadline, without cancelling a pull that may consume data.
  const poll = Effect.gen(function* () {
    if (!pending) {
      release?.();
      release = undefined;
      pending = yield* Effect.forkIn(pull, scope);
    }
    const result = yield* Effect.timeoutOption(Fiber.join(pending), "5 seconds");
    if (Option.isNone(result)) {
      return [];
    }
    pending = undefined;
    return result.value;
  });

  return {
    read: (sequence: number) => (sequence === -1 ? Effect.succeed([]) : readOnce(sequence, poll)),
    write: (sequence: number, frames: In) =>
      writeOnce(
        sequence,
        Effect.acquireUseRelease(
          Effect.suspend(() => {
            const ticket = budget.reserve(sizes.input(frames));
            return ticket ? Effect.succeed(ticket) : Effect.fail(lost);
          }),
          () => send(frames),
          (ticket) => Effect.sync(ticket),
        ),
      ),
  };
});

/** A runner connection can disappear without closing the program that owns the bytes. */
export const makeRelaySessions = Effect.fnUntraced(function* <Id extends string, Out, In, E>(
  lost: E,
  sizes: Sizes<Out, In>,
) {
  const budget = yield* RelayBudget;
  const owner = yield* Effect.scope;
  const opening = new Set<Id>();
  const sessions = new Map<
    Id,
    {
      active: boolean;
      readonly scope: Scope.Closeable;
      readonly read: (sequence: number) => Effect.Effect<Batch<Out>, E>;
      readonly write: (sequence: number, frames: In) => Effect.Effect<void, E>;
    }
  >();

  const close = (id: Id) =>
    Effect.suspend(() => {
      const current = sessions.get(id);
      return current === undefined ? Effect.void : Scope.close(current.scope, Exit.void);
    });

  // The client may have gone away without closing, including before it got the opening reply.
  yield* Effect.gen(function* () {
    for (;;) {
      yield* Effect.sleep("30 seconds");
      for (const current of sessions.values()) {
        if (current.active) {
          current.active = false;
        } else {
          yield* Effect.forkIn(Scope.close(current.scope, Exit.void), owner, { startImmediately: true });
        }
      }
    }
  }).pipe(Effect.forkScoped);

  const start = <F>(id: Id, open: Effect.Effect<Endpoint<Out, In, E>, F, Scope.Scope>) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        if (opening.has(id) || sessions.has(id)) {
          return yield* Effect.fail(lost);
        }
        opening.add(id);
        const scope = yield* Scope.fork(owner);
        yield* restore(
          Effect.gen(function* () {
            yield* Effect.acquireRelease(
              Effect.suspend(() => {
                const ticket = budget.channel(1);
                return ticket ? Effect.succeed(ticket) : Effect.fail(lost);
              }),
              (ticket) => Effect.sync(ticket),
            );
            const endpoint = yield* open;
            const current = yield* relay(endpoint, lost, sizes);
            yield* Effect.acquireRelease(
              Effect.sync(() => sessions.set(id, { ...current, active: true, scope })),
              () =>
                Effect.sync(() => {
                  sessions.delete(id);
                }),
            );
          }).pipe(Scope.provide(scope), Effect.provideService(RelayBudget, budget)),
        ).pipe(
          Effect.onError(() => Scope.close(scope, Exit.void)),
          Effect.ensuring(
            Effect.sync(() => {
              opening.delete(id);
            }),
          ),
        );
      }),
    );

  const find = Effect.fnUntraced(function* (id: Id) {
    const current = sessions.get(id);
    if (!current) {
      return yield* Effect.fail(lost);
    }
    current.active = true;
    return current;
  });

  return {
    start,
    close,
    read: (id: Id, sequence: number) => Effect.flatMap(find(id), (session) => session.read(sequence)),
    write: (id: Id, sequence: number, frames: In) =>
      Effect.flatMap(find(id), (session) => session.write(sequence, frames)),
  };
});

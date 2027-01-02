import { expect, it } from "@effect/vitest";
import { ProviderId } from "@loft/domain/Template";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { RpcClientDefect, RpcClientError } from "effect/rpc/RpcClientError";

import { MachineProblem, StreamId, WINDOW } from "../ProgramRpcs.ts";
import { makeWriting, reading } from "./programStreams.ts";
import type { MachineClient } from "./programClient.ts";
import { providerBy } from "./provider.ts";

const stream = StreamId.make("one");
const failure = new RpcClientError({ reason: new RpcClientDefect({ message: "Lost connection", cause: undefined }) });

it.effect("fails the stream if the server never learns it can send more", () =>
  Effect.gen(function* () {
    const items = Stream.concat(Stream.make({ _tag: "Bytes" as const, bytes: new Uint8Array(WINDOW) }), Stream.never);
    const output = reading({ taken: () => Effect.fail(failure) }, stream, items);

    expect(yield* Effect.flip(Stream.runDrain(output))).toBe(failure);
  }),
);

it.effect("refuses later writes and end after a send loses the connection", () =>
  Effect.gen(function* () {
    const client = { send: () => Effect.fail(failure), end: () => Effect.void };
    const { write, end } = yield* makeWriting(client, stream);

    yield* write(new Uint8Array(1));
    expect(yield* Effect.flip(write(new Uint8Array(WINDOW)))).toBe(failure);
    expect(yield* Effect.flip(end)).toBe(failure);
  }),
);

it.effect("does not give credit for a frame still waiting for its reader", () =>
  Effect.gen(function* () {
    const ready = yield* Deferred.make<void>();
    const credits: number[] = [];
    const items = Stream.concat(
      Stream.make({ _tag: "Connected" as const }),
      Stream.fromEffect(
        Effect.as(Deferred.succeed(ready, undefined), { _tag: "Bytes" as const, bytes: new Uint8Array(WINDOW) }),
      ),
    );
    const output = reading(
      {
        taken: ({ bytes }) =>
          Effect.sync(() => {
            credits.push(bytes);
          }),
      },
      stream,
      items,
    );

    yield* Stream.runForEach(output, () => Effect.never).pipe(Effect.forkScoped);
    yield* Deferred.await(ready);
    yield* TestClock.adjust(0);
    expect(credits).toEqual([]);
  }),
);

const ports = {
  create: () => Effect.never,
  wake: () => Effect.never,
  sleep: () => Effect.never,
  resize: () => Effect.never,
  destroy: () => Effect.never,
  list: () => Effect.never,
  vitals: () => Effect.never,
  taken: () => Effect.never,
  connect: () => Stream.never,
  reach: () => Stream.never,
};

it.effect("closes a refused port and an empty handshake while the caller remains open", () =>
  Effect.gen(function* () {
    let active = 0;
    const opening = (result: Stream.Stream<never, MachineProblem>) =>
      Stream.unwrap(
        Effect.gen(function* () {
          yield* Effect.acquireRelease(
            Effect.sync(() => active++),
            () => Effect.sync(() => active--),
          );
          return result;
        }),
      );
    const client: MachineClient = {
      ...ports,
      run: () => Stream.never,
      send: () => Effect.never,
      end: () => Effect.never,
      connect: () => opening(Stream.fail(new MachineProblem({ reason: "Refused", detail: "closed" }))),
      reach: () => opening(Stream.empty),
    };
    const named = { id: ProviderId.make("one"), name: "sandbox", most: {} };
    const provider = providerBy(named, { client, resizes: false }, Effect.void);
    const connect = yield* Effect.fromNullishOr(provider.connect);
    const reach = yield* Effect.fromNullishOr(provider.reach);

    expect((yield* Effect.flip(connect("one", 80)))._tag).toBe("PortClosed");
    expect(active).toBe(0);
    expect((yield* Effect.flip(reach("one", { host: "localhost", port: 80 })))._tag).toBe("ProviderError");
    expect(active).toBe(0);
  }),
);

for (const operation of ["send", "end", "refused"]) {
  it.effect(`settles a running command when stdin fails: ${operation}`, () =>
    Effect.gen(function* () {
      const stopped = yield* Deferred.make<void>();
      const exit = yield* Deferred.make<number>();
      const output = Stream.concat(
        Stream.make({ _tag: "Started" as const }),
        Stream.fromEffect(Effect.map(Deferred.await(exit), (code) => ({ _tag: "Ended" as const, code }))),
      ).pipe(Stream.ensuring(Deferred.succeed(stopped, undefined)));

      const refused = new MachineProblem({ reason: "Refused", detail: "stdin closed" });
      const client: MachineClient = {
        run: () => output,
        send: () => Effect.fail(operation === "refused" ? refused : failure),
        end: () => Effect.fail(failure),
        ...ports,
      };

      const named = { id: ProviderId.make("one"), name: "sandbox", most: {} };
      const provider = providerBy(named, { client, resizes: false }, Effect.void);
      const program = yield* provider.open("one", ["cat"], { stdout: () => {}, stderr: () => {} });

      if (operation === "end") {
        yield* program.closeInput;
      } else {
        yield* program.write(new Uint8Array([1]));
      }

      if (operation === "refused") {
        yield* Deferred.succeed(exit, 42);
        expect(yield* program.exited).toBe(42);
      } else {
        expect(yield* Effect.flip(program.exited)).toMatchObject({ reason: "Unavailable" });
      }
      yield* Deferred.await(stopped);
    }),
  );
}

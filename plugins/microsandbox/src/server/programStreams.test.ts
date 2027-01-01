import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { RpcClientDefect, RpcClientError } from "effect/rpc/RpcClientError";

import { StreamId, WINDOW } from "../ProgramRpcs.ts";
import { makeWriting, reading } from "./programStreams.ts";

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

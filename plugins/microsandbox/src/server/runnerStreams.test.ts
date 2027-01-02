import { expect, it } from "@effect/vitest";
import { makeRelayBudget, RelayBudget } from "@loft/plugin/server/Programs";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";

import { StreamId } from "../ProgramRpcs.ts";
import { hearEndpoint, makeSessions, machineEndpoint } from "./runnerStreams.ts";

const stream = StreamId.make("one");
const bytes = new Uint8Array([5]);

it.effect("retains stdout, stderr and the pending input across interrupted calls without a second write or EOF", () =>
  Effect.gen(function* () {
    const sessions = yield* makeSessions;
    const writes: Array<Uint8Array | null> = [];
    const started = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const credits: number[] = [];
    const output = Stream.make({ _tag: "Stdout" as const, bytes }, { _tag: "Stderr" as const, bytes });
    const send = (frame: Uint8Array | null) =>
      Effect.gen(function* () {
        writes.push(frame);
        yield* Deferred.succeed(started, undefined);
        yield* Deferred.await(release);
      });
    yield* sessions.start(
      stream,
      machineEndpoint(
        {
          send: (frame) => send(frame.bytes),
          end: () => send(null),
          taken: (credit) =>
            Effect.sync(() => {
              credits.push(credit.bytes);
            }),
        },
        stream,
        output,
      ),
    );

    const write = sessions.write(stream, 0, bytes);
    const first = yield* Effect.forkScoped(write);
    yield* Deferred.await(started);
    yield* Fiber.interrupt(first);
    yield* Deferred.succeed(release, undefined);
    yield* write;
    const end = sessions.write(stream, 1, null);
    yield* end;
    yield* end;
    expect(writes).toEqual([bytes, null]);
    const read = sessions.read(stream, 0);
    yield* read;
    expect(yield* read).toEqual([
      { _tag: "Stdout", bytes },
      { _tag: "Stderr", bytes },
    ]);
    expect(yield* sessions.read(stream, 1)).toBeNull();
    expect(credits).toEqual([2]);
  }),
);

it.effect("rejects input after a handshake closes before its first read", () =>
  Effect.gen(function* () {
    const endpoint = yield* Effect.scoped(
      hearEndpoint(() => Effect.never, { origin: "https://example.org", pin: null }),
    );

    expect(yield* Effect.isFailure(endpoint.send(bytes))).toBe(true);
  }),
);

it.effect("refuses input on a second handshake when unread input fills the shared byte budget", () =>
  Effect.gen(function* () {
    const open = hearEndpoint(() => Effect.never, { origin: "https://example.org", pin: null });
    const second = yield* open;

    yield* Effect.scoped(
      Effect.gen(function* () {
        const first = yield* open;
        yield* first.send(new Uint8Array(64));
        expect(yield* Effect.isFailure(second.send(bytes))).toBe(true);
      }),
    );

    yield* second.send(new Uint8Array(64));
  }).pipe(Effect.provideService(RelayBudget, makeRelayBudget({ channels: 2, bytes: 64 }))),
);

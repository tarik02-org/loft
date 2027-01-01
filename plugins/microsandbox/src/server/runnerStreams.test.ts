import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";

import { StreamId } from "../ProgramRpcs.ts";
import { makeSessions, machineEndpoint } from "./runnerStreams.ts";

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

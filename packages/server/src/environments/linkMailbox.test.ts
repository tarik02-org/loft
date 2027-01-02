import { expect, it } from "@effect/vitest";
import { RelayBudget, makeRelayBudget } from "@loft/plugin/server/Programs";
import * as Effect from "effect/Effect";
import * as Socket from "effect/socket/Socket";

import { relayMailbox, makeRelayWriter } from "./linkMailbox.ts";

it.effect("does not acknowledge frames after the relay socket closes", () =>
  Effect.gen(function* () {
    const { writer } = yield* makeRelayWriter();
    yield* writer.write(new Socket.CloseEvent());

    expect(yield* Effect.isFailure(writer.write("late"))).toBe(true);
    expect(yield* Effect.isFailure(writer.writeAll(["also late"]))).toBe(true);
  }),
);

it.effect("shares bytes between daemon callbacks and socket batches before either queue fills", () =>
  Effect.gen(function* () {
    const daemon = yield* relayMailbox<Uint8Array, string>("overflow");
    const { writer } = yield* makeRelayWriter();
    daemon.offer(new Uint8Array(48));

    const error = yield* Effect.flip(writer.writeAll([new Uint8Array(16), "extra"]));
    expect(error.reason._tag).toBe("SocketWriteError");

    daemon.offer(new Uint8Array(17));
    expect(yield* Effect.flip(daemon.overflow)).toBe("overflow");
  }).pipe(Effect.provideService(RelayBudget, makeRelayBudget({ channels: 2, bytes: 64 }))),
);

it.effect("holds daemon bytes while the runner write is waiting for its reply", () =>
  Effect.gen(function* () {
    const daemon = yield* relayMailbox<Uint8Array, string>("overflow");
    const { writer } = yield* makeRelayWriter();
    daemon.offer(new Uint8Array(64));
    yield* daemon.pull;
    expect(yield* Effect.isFailure(writer.write("next"))).toBe(true);
  }).pipe(Effect.provideService(RelayBudget, makeRelayBudget({ channels: 2, bytes: 64 }))),
);

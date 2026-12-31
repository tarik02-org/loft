import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import { PortLost } from "@loft/plugin/server/PortConnection";
import type { PortConnection } from "@loft/plugin/server/PortConnection";
import * as Bytes from "effect/Bytes";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Sink from "effect/Sink";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";
import { Client } from "yamux-js";

import { NotConnected, serveSocks } from "../src/server/tunnel/socks.ts";
import { serveYamux } from "../src/server/tunnel/yamux.ts";

type Dial = (host: string, port: number) => Effect.Effect<PortConnection, NotConnected>;

/** Asks in the words of RFC 1928 for a connection to a name. */
const asking = (host: string, port: number) => {
  const name = new TextEncoder().encode(host);
  return Uint8Array.of(5, 1, 0, 5, 1, 0, 3, name.length, ...name, port >> 8, port & 255);
};
const GREETED = [5, 0];
const MADE = [...GREETED, 5, 0, 0, 1, 0, 0, 0, 0, 0, 0];

/** Another's end of a tunnel, which asks ours for connections. */
const tunnelTo = Effect.fnUntraced(function* (dial: Dial) {
  const client = yield* Effect.acquireRelease(
    // Each of its streams listens to it.
    Effect.sync(() => new Client({ enableKeepAlive: false }).setMaxListeners(0)),
    (one) => Effect.sync(() => one.destroy()),
  );
  const wire = yield* NodeSocket.fromDuplex(Effect.succeed(client));
  yield* Effect.forkScoped(serveYamux(wire, serveSocks(dial)));
  /** Sends all of this, and answers with what came back: so many bytes, or all until the other side ends. */
  return Effect.fnUntraced(function* (sent: Uint8Array, count = Infinity) {
    const stream = client.open();
    const { writer, ...socket } = yield* NodeSocket.fromDuplex(Effect.succeed(stream));
    const pull = yield* Socket.readerBytes({ ...socket, writer });
    yield* Effect.forkScoped(Effect.flatMap(writer, ({ write }) => Effect.andThen(write(sent), Effect.never)));
    const got: Array<Uint8Array> = [];
    let size = 0;
    while (size < count) {
      const more = yield* Effect.orElseSucceed(pull, () => []);
      if (more.length === 0) {
        break;
      }
      got.push(...more);
      size += more.reduce((sum, { length }) => sum + length, 0);
    }
    return Bytes.concat(got);
  }, Effect.scoped);
});

/** Says again what it hears. */
const echo = Effect.map(Queue.unbounded<Uint8Array>(), (heard): PortConnection => ({
  output: Stream.fromQueue(heard),
  input: Sink.forEach((bytes) => Queue.offer(heard, bytes)),
}));
/** Says this and no more. */
const saying = (output: PortConnection["output"]): PortConnection => ({ output, input: Sink.drain });

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) => Effect.scoped(effect);
const bytes = (size: number, seed: number) => Uint8Array.from({ length: size }, (_, at) => (at * 31 + seed) % 251);

it.live("leads many connections at once to where they ask, each with its own bytes", () =>
  Effect.gen(function* () {
    const asked: Array<string> = [];
    const sent = Array.from({ length: 40 }, (_, at) => bytes(300_000, at));
    const got = yield* run(
      Effect.gen(function* () {
        const through = yield* tunnelTo((host, port) => {
          asked.push(`${host}:${port}`);
          return echo;
        });
        return yield* Effect.forEach(
          sent,
          (one, at) => through(Bytes.concat([asking("studio.localhost", 5173 + at), one]), MADE.length + one.length),
          { concurrency: "unbounded" },
        );
      }),
    );
    expect(asked.toSorted()).toEqual(sent.map((_, at) => `studio.localhost:${5173 + at}`));
    expect(
      got.every((one, at) => Buffer.compare(one, Bytes.concat([Uint8Array.from(MADE), sent[at] ?? one])) === 0),
    ).toBe(true);
  }),
);

it.live("says why there is no connection, and goes on with the next one", () =>
  Effect.gen(function* () {
    const reasons = { "a.test": "notAllowed", "b.test": "unreachable", "c.test": "refused" } as const;
    const seen = yield* run(
      Effect.gen(function* () {
        const through = yield* tunnelTo((host) =>
          host === "a.test" || host === "b.test" || host === "c.test"
            ? Effect.fail(new NotConnected({ reason: reasons[host] }))
            : Effect.succeed(saying(Stream.succeed(Uint8Array.of(7)))),
        );
        const codes = yield* Effect.forEach(Object.keys(reasons), (host) => through(asking(host, 80)));
        return {
          codes: codes.map((all) => all[GREETED.length + 1]),
          listening: yield* through(Uint8Array.of(5, 1, 0, 5, 2, 0, 1, 127, 0, 0, 1, 0, 80)),
          next: yield* through(asking("d.test", 80)),
        };
      }),
    );
    // As RFC 1928 numbers them: not allowed, host unreachable, connection refused, command not supported.
    expect(seen.codes).toEqual([2, 4, 5]);
    expect(seen.listening[GREETED.length + 1]).toBe(7);
    expect([...seen.next]).toEqual([...MADE, 7]);
  }),
);

/** Speaks with our end by hand, in the bytes of the specification. */
const byHand = Effect.fnUntraced(function* (serve: (stream: PortConnection) => Effect.Effect<void, PortLost>) {
  const [toUs, fromUs] = [yield* Queue.unbounded<Uint8Array>(), yield* Queue.unbounded<Uint8Array>()];
  const socket = Socket.make({
    reader: Effect.succeed({ pull: Queue.takeAll(toUs), upgrade: Socket.SocketUpgradeError.unsupported }),
    writer: Effect.succeed({
      write: (chunk) => (chunk instanceof Uint8Array ? Effect.asVoid(Queue.offer(fromUs, chunk)) : Effect.void),
      writeAll: () => Effect.void,
    }),
  });
  const ended = yield* Effect.forkScoped(serveYamux(socket, serve));
  const say = (type: number, flags: number, id: number, length: number, body: ReadonlyArray<number> = []) => {
    const [high, low] = [Math.floor(length / 65_536), length % 65_536];
    const all = Uint8Array.of(0, type, 0, flags, 0, 0, 0, id, high >> 8, high & 255, low >> 8, low & 255, ...body);
    return Queue.offer(toUs, all);
  };
  return { say, toUs, fromUs, ended };
});

it.live("takes no more from who speaks than the other end has room for", () =>
  Effect.gen(function* () {
    let taken = 0;
    const seen = yield* run(
      Effect.gen(function* () {
        const endless = Stream.forever(
          Stream.fromEffect(
            Effect.sync(() => {
              taken += 1000;
              return new Uint8Array(1000);
            }),
          ),
        );
        const { say, fromUs } = yield* byHand(({ input }) => Stream.run(endless, input));
        let total = 0;
        /** All that was sent, once it is so much. */
        const sent = (least: number) =>
          Effect.map(Queue.clear(fromUs), (all) => {
            total += all.filter((one) => one[1] === 0).reduce((sum, { length }) => sum + length - 12, 0);
            return total;
          }).pipe(waitUntil(`${least} bytes`, (now) => now >= least));
        yield* say(1, 1, 1, 0);
        const first = yield* sent(256 * 1024);
        yield* say(1, 0, 1, 5000);
        const second = yield* sent(first + 5000);
        return { first, second, third: yield* sent(second).pipe(stays((now) => now === second)) };
      }),
    );
    const all = 256 * 1024 + 5000;
    expect(seen).toEqual({ first: 256 * 1024, second: all, third: all });
    expect(taken).toBeLessThan(2 * 256 * 1024);
  }),
);

it.live("answers a ping, and leaves who sends more than there is room for", () =>
  Effect.gen(function* () {
    const seen = yield* run(
      Effect.gen(function* () {
        const isServed = yield* Deferred.make<void>();
        const { say, fromUs, ended } = yield* byHand(() =>
          Effect.andThen(Deferred.succeed(isServed, undefined), Effect.never),
        );
        yield* say(2, 1, 0, 70_000);
        const answer = yield* Queue.take(fromUs);
        yield* say(1, 1, 3, 0);
        yield* Deferred.await(isServed);
        yield* say(0, 0, 3, 256 * 1024 + 1);
        return { answer: [...answer], end: yield* Effect.flip(Fiber.join(ended)) };
      }),
    );
    expect(seen.answer).toEqual([0, 2, 0, 2, 0, 0, 0, 0, 0, 1, 17, 112]);
    expect(seen.end._tag).toBe("YamuxBroken");
  }),
);

it.live("tells the other end when a connection breaks off", () =>
  Effect.gen(function* () {
    const resets = yield* run(
      Effect.gen(function* () {
        const { say, fromUs } = yield* byHand(() => Effect.fail(new PortLost({})));
        yield* say(1, 1, 5, 0);
        return yield* Effect.map(Queue.takeN(fromUs, 2), (all) => all.map((one) => [one[3], one[7]]));
      }),
    );
    // First that it is taken, then that it is reset.
    expect(resets).toEqual([
      [2, 5],
      [8, 5],
    ]);
  }),
);

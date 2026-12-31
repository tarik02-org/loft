import { PortLost } from "@loft/plugin/server/PortConnection";
import type { PortConnection } from "@loft/plugin/server/PortConnection";
import * as Bytes from "effect/Bytes";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Pull from "effect/Pull";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

// SOCKS 5 as a server speaks it that asks for no sign-in and only makes connections: RFC 1928.

const VERSION = 5;
const CONNECT = 1;
const Kind = { v4: 1, name: 3 } as const;
/** What is answered, by why. */
const Answer = { made: 0, failed: 1, notAllowed: 2, unreachable: 4, refused: 5, noCommand: 7, noKind: 8 } as const;

/** How long somebody may take to say where they want to go. */
const PATIENCE = "10 seconds";
/** How long the rest of what is sent may take once the other side has said all. */
const REST = "10 seconds";

/** Why no connection is made, as whoever asks for it is told. */
export class NotConnected extends Schema.TaggedError<NotConnected>()("NotConnected", {
  reason: Schema.Literals(["notAllowed", "unreachable", "refused"]),
}) {}

const answered = (code: number) => Uint8Array.of(VERSION, code, 0, Kind.v4, 0, 0, 0, 0, 0, 0);

/** Reads so many bytes at a time, and then hands on what is left as it comes. */
const makeReader = Effect.fnUntraced(function* (output: PortConnection["output"]) {
  const pull = yield* Stream.toPull(output);
  let held: Uint8Array = new Uint8Array();
  const next = Effect.fnUntraced(function* (count: number) {
    while (held.length < count) {
      const all = yield* Pull.catchDone(pull, () => Effect.fail(new PortLost({})));
      held = Bytes.concat([held, ...all]);
    }
    const bytes = held.subarray(0, count);
    held = held.subarray(count);
    return bytes;
  });
  return {
    next,
    rest: Stream.suspend(() => {
      const more = Stream.fromPull(Effect.succeed(pull));
      return held.length === 0 ? more : Stream.concat(Stream.succeed(held), more);
    }),
  };
});

/** Leads one connection to where it asks to go, if `dial` lets it, until both sides have said all. */
export const serveSocks =
  <R>(dial: (host: string, port: number) => Effect.Effect<PortConnection, NotConnected, R>) =>
  ({ output, input }: PortConnection): Effect.Effect<void, PortLost, Exclude<R, Scope.Scope>> =>
    Effect.gen(function* () {
      const { next, rest } = yield* makeReader(output);
      const byte = Effect.map(next(1), ([value = 0]) => value);

      const asked = Effect.gen(function* () {
        const [, command = 0, , kind = 0] = yield* next(4);
        if (kind !== Kind.v4 && kind !== Kind.name) {
          return Answer.noKind;
        }
        const host = kind === Kind.v4 ? (yield* next(4)).join(".") : new TextDecoder().decode(yield* next(yield* byte));
        const [high = 0, low = 0] = yield* next(2);
        return command === CONNECT ? { host, port: high * 256 + low } : Answer.noCommand;
      });

      const [version = 0, ways = 0] = yield* Effect.timeoutOrElse(next(2), {
        duration: PATIENCE,
        orElse: () => Effect.fail(new PortLost({})),
      });
      if (version !== VERSION) {
        return;
      }
      yield* next(ways);
      let sending: Fiber.Fiber<void, PortLost> | undefined;
      const led = Stream.unwrap(
        Effect.gen(function* () {
          const where = yield* Effect.timeoutOrElse(asked, {
            duration: PATIENCE,
            orElse: () => Effect.fail(new PortLost({})),
          });
          if (typeof where === "number") {
            return Stream.succeed(answered(where));
          }
          const made = yield* Effect.result(dial(where.host, where.port));
          if (made._tag === "Failure") {
            return Stream.succeed(answered(Answer[made.failure.reason]));
          }
          sending = yield* Effect.forkScoped(Stream.run(rest, made.success.input));
          return Stream.concat(Stream.succeed(answered(Answer.made)), made.success.output);
        }),
      );
      yield* Stream.succeed(Uint8Array.of(VERSION, 0)).pipe(Stream.concat(led), Stream.run(input));
      if (sending !== undefined) {
        yield* Effect.ignore(Effect.timeout(Fiber.join(sending), REST));
      }
    }).pipe(Effect.scoped);

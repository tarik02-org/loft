import type { Environment, EnvironmentUnavailable } from "@loft/domain/Environment";
import { HostClosed, PortClosed, PortLost } from "@loft/plugin/server/PortConnection";
import type { HostPort, PortConnection } from "@loft/plugin/server/PortConnection";
import type * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";

import { unavailable } from "./failures.ts";
import { noAnswer } from "./localPort.ts";
import type { ProgramWord, ServerWord } from "./linkWords.ts";

/**
 * So many bytes may be on the way before the other side has said that it took them. A download that nobody reads would
 * else fill the memory, or hold up all else that the computer says. `WINDOW` in `crates/cli/src/link/words.rs` is the same.
 */
const WINDOW = 256 * 1024;
/** Said not for each few bytes, and long before the other side has to wait. */
const TOLD_AFTER = WINDOW / 4;

type Closed = Extract<ProgramWord, { readonly type: "closed" }>;
type PortWord = Extract<ProgramWord, { readonly type: "opened" | "ended" | "taken" }>;

interface Refused {
  readonly _tag: "Refused";
  readonly reason: Closed["reason"];
}

interface Port {
  readonly opened: Deferred.Deferred<void, Refused>;
  readonly came: Queue.Queue<Uint8Array, PortLost | Cause.Done>;
  /** What may be sent, in bytes. */
  readonly room: Semaphore.Semaphore;
  readonly lost: Deferred.Deferred<never, PortLost>;
  /** Of what came, what the computer does not know to be taken; and how much of that is. */
  held: number;
  taken: number;
  /** Of what was sent, what the computer has not taken yet. */
  sent: number;
  hasSaidAll: boolean;
  hasHeardAll: boolean;
}

interface Speaker {
  readonly say: (word: ServerWord) => void;
  readonly send: (channel: number, bytes: Uint8Array) => void;
}

type Named = Pick<Environment, "name">;

/** What it means that one could not be reached, where that is not about the computer itself. */
interface Meaning<E> {
  readonly nobody: E;
  readonly forbidden: E;
}

const refusalOf =
  <E>(environment: Named, { nobody, forbidden }: Meaning<E>) =>
  ({ reason }: Refused): E | EnvironmentUnavailable => {
    switch (reason) {
      case "nobody":
        return nobody;
      case "forbidden":
        return forbidden;
      case "paused":
        return unavailable(environment, "Away", "a person has paused it");
      case "trouble":
        return unavailable(environment, "Unreachable", "what closes agents in there does not answer");
      case undefined:
        return unavailable(environment, "Away", "it is not there any more");
    }
  };

/** The ports of one computer that somebody is connected to, by the numbers of their channels. */
export const makeLinkPorts = ({ say, send }: Speaker) => {
  const ports = new Map<number, Port>();

  /** Nothing if it is over already, as it is once both sides have said all. */
  const lose = Effect.fnUntraced(function* (id: number, why: string, reason?: Closed["reason"]) {
    const one = ports.get(id);
    if (one === undefined || !ports.delete(id)) {
      return;
    }
    const lost = new PortLost({ cause: why });
    yield* Deferred.fail(one.opened, { _tag: "Refused", reason } satisfies Refused);
    yield* Queue.fail(one.came, lost);
    yield* Deferred.fail(one.lost, lost);
  });
  const endIfDone = (id: number, one: Port) => {
    if (one.hasSaidAll && one.hasHeardAll) {
      ports.delete(id);
    }
  };

  const open = Effect.fnUntraced(function* <E>(
    word: Extract<ServerWord, { readonly type: "port" | "reach" }>,
    refused: (why: Refused) => E,
  ) {
    const { id } = word;
    const one: Port = {
      opened: yield* Deferred.make<void, Refused>(),
      came: yield* Queue.unbounded<Uint8Array, PortLost | Cause.Done>(),
      room: yield* Semaphore.make(WINDOW),
      lost: yield* Deferred.make<never, PortLost>(),
      held: 0,
      taken: 0,
      sent: 0,
      hasSaidAll: false,
      hasHeardAll: false,
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        ports.set(id, one);
        say(word);
      }),
      () =>
        Effect.sync(() => {
          if (ports.delete(id)) {
            say({ type: "close", id });
          }
        }),
    );
    yield* Effect.catchTag(Deferred.await(one.opened), "Refused", (error) => Effect.fail(refused(error)));

    const write = Effect.fnUntraced(function* (piece: Uint8Array) {
      yield* Effect.raceFirst(one.room.take(piece.length), Deferred.await(one.lost));
      if (!ports.has(id)) {
        return yield* Deferred.await(one.lost);
      }
      one.sent += piece.length;
      send(id, piece);
      return undefined;
    });
    const connection: PortConnection = {
      output: Stream.tap(Stream.fromQueue(one.came), (bytes) =>
        Effect.sync(() => {
          one.taken += bytes.length;
          if (one.taken >= TOLD_AFTER && ports.has(id)) {
            say({ type: "taken", id, bytes: one.taken });
            one.held -= one.taken;
            one.taken = 0;
          }
        }),
      ),
      input: Sink.forEach((bytes: Uint8Array) => Effect.forEach(piecesOf(bytes), write, { discard: true })).pipe(
        Sink.mapEffect(() =>
          Effect.suspend(() => {
            if (!ports.has(id)) {
              return Deferred.await(one.lost);
            }
            one.hasSaidAll = true;
            say({ type: "ended", id });
            endIfDone(id, one);
            return Effect.void;
          }),
        ),
      ),
    };
    return connection;
  });

  return {
    has: (id: number) => ports.has(id),
    data: (id: number, bytes: Uint8Array) =>
      Effect.suspend(() => {
        const one = ports.get(id);
        if (one === undefined) {
          return Effect.void;
        }
        one.held += bytes.length;
        if (one.held > WINDOW) {
          say({ type: "close", id });
          return lose(id, "The computer sent more than it may");
        }
        return Effect.asVoid(Queue.offer(one.came, bytes));
      }),
    hear: Effect.fnUntraced(function* (word: PortWord) {
      const one = ports.get(word.id);
      if (one === undefined) {
        return;
      }
      switch (word.type) {
        case "opened":
          yield* Deferred.succeed(one.opened, undefined);
          return;
        case "ended":
          one.hasHeardAll = true;
          yield* Queue.end(one.came);
          endIfDone(word.id, one);
          return;
        case "taken": {
          const bytes = Math.min(word.bytes, one.sent);
          one.sent -= bytes;
          yield* one.room.release(bytes);
        }
      }
    }),
    closed: ({ id, reason }: Closed) => lose(id, "The computer ended the connection", reason),
    endAll: (why: string) => Effect.forEach([...ports.keys()], (id) => lose(id, why), { discard: true }),

    connect: (id: number, environment: Named, port: number) =>
      open(
        { type: "port", id, port },
        refusalOf<PortClosed | EnvironmentUnavailable>(environment, {
          nobody: new PortClosed({ port }),
          forbidden: unavailable(environment, "Unreachable", `port ${port} is not to be reached there`),
        }),
      ),
    /** To another host from there. The computer has rules of its own for that, which its person has set. */
    reach: (id: number, environment: Named, { host, port }: HostPort) =>
      open(
        { type: "reach", id, host, port },
        refusalOf(environment, {
          nobody: noAnswer({ host, port }),
          forbidden: new HostClosed({
            detail: `its own rules do not allow ${host}. A person can allow it there: loft link allow ${host}`,
          }),
        }),
      ),
  };
};

/** Small enough to fit into the window beside others. */
const piecesOf = (bytes: Uint8Array): ReadonlyArray<Uint8Array> =>
  Array.from({ length: Math.ceil(bytes.length / TOLD_AFTER) }, (_, at) =>
    bytes.subarray(at * TOLD_AFTER, (at + 1) * TOLD_AFTER),
  );

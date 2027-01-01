import type { SentAgain } from "@loft/domain/sentAgain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type * as Rpc from "effect/rpc/Rpc";
import * as RpcClient from "effect/rpc/RpcClient";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import type * as RpcGroup from "effect/rpc/RpcGroup";

import { orAway, orOriginal } from "./ask.ts";
import type { ServerAway } from "./ask.ts";

/** The plugin's half in the server. */
export class OtherHalf extends Context.Service<
  OtherHalf,
  {
    /**
     * A connection to the plugin's half in the server, which opens again by itself. What was asked while there was none is
     * sent again if it is in `kinds`, by the names of the requests, and fails otherwise.
     */
    readonly connect: (
      kinds: Readonly<Record<string, SentAgain>>,
    ) => Effect.Effect<RpcClient.Protocol["Service"], never, Scope.Scope>;
  }
>()("@loft/plugin/client/OtherHalf") {}

const withAway = <A, E, R>(
  asked: Effect.Effect<A, E | RpcClientError, R> | Stream.Stream<A, E | RpcClientError, R>,
): Effect.Effect<A, E | ServerAway, R> | Stream.Stream<A, E | ServerAway, R> =>
  Stream.isStream(asked)
    ? Stream.catchTag(asked, "RpcClientError", (cause) => Stream.fail(orOriginal<E>(cause)))
    : orAway(asked);

/**
 * Asks the plugin's half in the server. A request in `sentAgain` is sent once more if the connection was gone before its
 * answer came, and a person need not know: `@loft/domain/sentAgain` has what each word there means. What makes something
 * is `once`. It has the `newId` of `@loft/domain/newId` in its payload, by which the server's half finds what it made
 * before (`once` of `@loft/database`).
 */
export const clientOf = Effect.fnUntraced(function* <Rpcs extends Rpc.Any>(
  group: RpcGroup.RpcGroup<Rpcs>,
  sentAgain?: Readonly<Partial<Record<Rpcs["_tag"], SentAgain>>>,
) {
  // SAFETY: a name without a word is as one that is not there.
  const protocol = yield* (yield* OtherHalf).connect((sentAgain ?? {}) as Readonly<Record<string, SentAgain>>);
  const client = yield* RpcClient.make(group, { flatten: true }).pipe(
    Effect.provideService(RpcClient.Protocol, protocol),
  );
  // SAFETY: what a request takes and answers is said by the type below, which is that of the same group.
  const ask = client as unknown as (
    ...given: ReadonlyArray<unknown>
  ) => Effect.Effect<unknown, RpcClientError> | Stream.Stream<unknown, RpcClientError>;
  // SAFETY: each request of the group is there under its name, and answers as before but for the error of the connection.
  return Object.fromEntries(
    Array.from(group.requests.keys(), (name) => [
      name,
      (...given: ReadonlyArray<unknown>) => withAway(ask(name, ...given)),
    ]),
  ) as RpcClient.RpcClient<Rpcs, ServerAway>;
});

/**
 * Takes all that a stream of that half tells, for as long as the plugin runs: again whenever the connection was lost, or
 * the server's half has stopped.
 */
export const followed = <A, E, R>(stream: Stream.Stream<A, E, R>, take: (value: A) => void) =>
  stream.pipe(
    Stream.runForEach((value) =>
      Effect.sync(() => take(value)).pipe(
        Effect.tapDefect((defect) =>
          Effect.logError("What a plugin's half in the server told was not taken", { defect }),
        ),
      ),
    ),
    Effect.exit,
    Effect.repeat(Schedule.spaced("1 second")),
    Effect.forkScoped,
  );

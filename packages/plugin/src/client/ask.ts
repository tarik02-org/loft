import type { SkipToken } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import { RpcClientError } from "effect/rpc/RpcClientError";
import * as Schema from "effect/Schema";

/** There is no connection, in words for a person. */
export class ServerAway extends Schema.TaggedError<ServerAway>()("ServerAway", { cause: Schema.Defect() }) {
  override get message(): string {
    return "Loft's server isn't responding";
  }
}
export const isServerAway = Schema.is(ServerAway);

export const isLost = Schema.is(RpcClientError);
export const away = (cause: RpcClientError) => new ServerAway({ cause });

// A plugin can use the same tag for an error of its own.
export const orOriginal = <E>(cause: E | RpcClientError): E | ServerAway => (isLost(cause) ? away(cause) : cause);

/** Without a connection a request waits a while for one, and then fails in words for a person. */
export const orAway = <A, E, R>(
  request: Effect.Effect<A, E | RpcClientError, R>,
): Effect.Effect<A, E | ServerAway, R> =>
  Effect.catchTag(request, "RpcClientError", (cause) => Effect.fail(orOriginal<E>(cause)));

/** A suspense query always runs, so it takes no `skipToken`. */
export const askingAlways =
  <A, E>(request: () => Effect.Effect<A, E>) =>
  () =>
    Effect.runPromise(request());

/**
 * What a query asks, for the `queryFn` of `useQuery` and `useQueries`, which wait for a promise. Nothing else in a plugin
 * does.
 *
 *     useQuery({ queryKey: [PLUGIN, "accounts"], queryFn: asking(() => client.accounts()) });
 *
 *
 * It never answers `skipToken`. But where a call answers nothing but a function, TypeScript looks into that only after the
 * other options, and `refetchInterval` would not know what the data is.
 */
export const asking: <A, E>(request: () => Effect.Effect<A, E>) => (() => Promise<A>) | SkipToken = askingAlways;

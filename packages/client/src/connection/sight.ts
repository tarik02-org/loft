import type { SentAgain } from "@loft/domain/sentAgain";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import type { Protocol } from "effect/rpc/RpcClient";
import { RpcClientDefect, RpcClientError } from "effect/rpc/RpcClientError";
import type { FromServerEncoded, RequestEncoded } from "effect/rpc/RpcMessage";
import * as Stream from "effect/Stream";
import { createStore } from "zustand";

import { here } from "#/connection/place.ts";

// An app that nobody can see goes on with what it counts and tells of, and ends what is only there to be seen.

/** Who looks at something else for a moment comes back to all of it as it is. */
const AFTER = Duration.minutes(1);

interface Sight {
  /** Nobody could see the app for that long. */
  readonly isResting: boolean;
}
export const sight = createStore<Sight>(() => ({ isResting: false }));
export const isResting = (): boolean => sight.getState().isResting;

/** Goes by whether the app can be seen, for as long as this runs. */
export const followSight = Stream.callback<boolean>((told) =>
  Effect.acquireRelease(
    Effect.map(here, (place) =>
      place.followSight((isSeen) => {
        Queue.offerUnsafe(told, isSeen);
      }),
    ),
    (stop) => Effect.sync(stop),
  ),
).pipe(
  Stream.switchMap((isSeen) =>
    Stream.fromEffect(isSeen ? Effect.succeed(false) : Effect.as(Effect.sleep(AFTER), true)),
  ),
  Stream.runForEach((now) =>
    Effect.sync(() => {
      sight.setState({ isResting: now });
    }),
  ),
);

/** For who follows a stream, one that has ended for this is as one whose connection is lost: it is asked for anew. */
const UNSEEN = new RpcClientError({
  reason: new RpcClientDefect({ message: "Nobody can see the app", cause: undefined }),
});

/** A stream that is only there to be seen. */
interface Seen {
  readonly clientId: number;
  readonly request: RequestEncoded;
  /** It was asked for while nobody can see the app, and the server hears of it once somebody can. */
  isHeld: boolean;
}

const keyOf = (clientId: number, id: string | number) => `${clientId}/${id}`;

/** Ends each stream that is `sight` in `kinds` while the app rests, and holds those back that are asked for meanwhile. */
export const restingUnseen = Effect.fnUntraced(function* (
  protocol: Protocol["Service"],
  kinds: Readonly<Record<string, SentAgain | undefined>>,
) {
  const clients = new Map<number, (message: FromServerEncoded) => Effect.Effect<void>>();
  const seen = new Map<string, Seen>();

  const lose = ({ clientId, request }: Seen, error: RpcClientError) => {
    seen.delete(keyOf(clientId, request.id));
    return clients.get(clientId)?.({ _tag: "ClientProtocolError", error, requestIds: [request.id] }) ?? Effect.void;
  };

  const end = (one: Seen) =>
    Effect.andThen(
      // Without a connection there is nothing to end.
      Effect.ignore(protocol.send(one.clientId, { _tag: "Interrupt", requestId: one.request.id })),
      lose(one, UNSEEN),
    );

  const begin = (one: Seen) => {
    one.isHeld = false;
    return Effect.catchTag(protocol.send(one.clientId, one.request), "RpcClientError", (error) => lose(one, error));
  };

  const look = Effect.suspend(() => {
    const isNow = isResting();
    return Effect.forEach(
      [...seen.values()].filter(({ isHeld }) => isHeld !== isNow),
      isNow ? end : begin,
      { discard: true },
    );
  });

  const changes = yield* Queue.sliding<void>(1);
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      sight.subscribe(() => {
        Queue.offerUnsafe(changes, undefined);
      }),
    ),
    (leave) => Effect.sync(leave),
  );
  yield* Queue.take(changes).pipe(Effect.andThen(look), Effect.forever, Effect.forkScoped);

  const isOver = (message: FromServerEncoded, { request }: Seen): boolean => {
    if (message._tag === "ClientProtocolError") {
      // Without any, all that was asked is lost.
      return message.requestIds?.includes(request.id) ?? true;
    }
    return message._tag === "Defect" || (message._tag === "Exit" && message.requestId === request.id);
  };

  return {
    ...protocol,
    run: (clientId, take) => {
      clients.set(clientId, take);
      return protocol.run(clientId, (message) => {
        for (const [key, one] of seen) {
          if (one.clientId === clientId && isOver(message, one)) {
            seen.delete(key);
          }
        }
        return take(message);
      });
    },
    send: (clientId, message, transferables) => {
      if (message._tag === "Interrupt") {
        const key = keyOf(clientId, message.requestId);
        const wasHeld = seen.get(key)?.isHeld === true;
        seen.delete(key);
        return wasHeld ? Effect.void : protocol.send(clientId, message, transferables);
      }
      if (message._tag !== "Request" || kinds[message.tag] !== "sight") {
        return protocol.send(clientId, message, transferables);
      }
      const one: Seen = { clientId, request: message, isHeld: isResting() };
      const key = keyOf(clientId, message.id);
      seen.set(key, one);
      return one.isHeld
        ? Effect.void
        : Effect.tapError(protocol.send(clientId, message, transferables), () => Effect.sync(() => seen.delete(key)));
    },
  } satisfies Protocol["Service"];
});

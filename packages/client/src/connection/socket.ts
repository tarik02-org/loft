import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Socket from "effect/socket/Socket";

import { checkSession } from "#/connection/client.ts";
import { connection, PATIENCE } from "#/connection/connection.ts";
import { here, sessionOf } from "#/connection/place.ts";

/** Where a WebSocket of the server is. */
export const addressOf = (path: string): Effect.Effect<string> =>
  Effect.map(here, ({ address }) => `${address.replace(/^http/, "ws")}${path}`);

/** That of an app gets its session along. A WebSocket is made once its address is known, and so the place is too. */
export const Connector = Layer.effect(
  Socket.WebSocketConstructor,
  Effect.map(Socket.WebSocketConstructor, (connect) => (address, options) => {
    const place = Effect.runSync(here);
    return place.app === undefined ? connect(address, options) : place.app.connect(address, sessionOf(place));
  }),
).pipe(Layer.provide(Socket.layerWebSocketConstructorGlobal));

/** When to connect again, for as long as somebody wants to. */
export const again = Schedule.spaced("1 second").pipe(
  Schedule.modifyDelay(({ duration }) =>
    // A browser does not say why a WebSocket was refused, so the session may be over.
    Effect.as(Effect.promise(checkSession), duration),
  ),
);

/** As the standard numbers the states of a WebSocket. */
const OPEN = 1;

/** What there is of a WebSocket in all places. */
interface Connected {
  readonly readyState: number;
  readonly send: (message: string) => void;
}

interface SocketHandlers {
  /** Each time that there is a connection. */
  readonly onOpen: () => void;
  /** Answers whether that was the last one: it is not opened again then. */
  readonly onMessage: (data: Uint8Array | string) => boolean;
  /** Whether there has been no connection for longer than it takes to make one. */
  readonly onAway: (isAway: boolean) => void;
  /** Something that was said is not sent any more. It is told once until there is a connection again. */
  readonly onLost: () => void;
}

/**
 * Fails once the page finds that the server does not answer. A network that is gone closes no WebSocket for minutes, and
 * only the page's own connection is asked again and again whether it is there.
 */
const untilAway = Effect.callback<never, "Away">((resume) => {
  const leave = connection.subscribe((now, before) => {
    if (before.isConnected && !now.isConnected) {
      resume(Effect.fail("Away"));
    }
  });
  return Effect.sync(leave);
});

interface SocketHandle {
  /** Without a connection it waits for one, for a moment. */
  readonly send: (message: string) => void;
  /** For what is said anew with each connection. Answers whether it was sent. */
  readonly sendNow: (message: string) => boolean;
}

/**
 * A WebSocket to the server that opens again whenever it closes, for as long as the scope is there. Screens of terminals
 * have one each: over the connection for all else, which speaks JSON, their bytes would be a third more and hold that up.
 */
export const openSocket = Effect.fnUntraced(function* (
  path: string,
  { onOpen, onMessage, onAway, onLost }: SocketHandlers,
) {
  /** The last one, whatever has become of it. */
  let current: Connected | undefined;
  let isOpen = false;
  /** What was said without a connection. After `PATIENCE` nothing waits any more: it would come as a surprise later. */
  let waiting: Array<string> | undefined = [];
  let hasLost = false;
  const lose = () => {
    if (!hasLost) {
      hasLost = true;
      onLost();
    }
  };
  const patience = yield* FiberHandle.make<void, never>();
  const wait = FiberHandle.run(
    patience,
    Effect.delay(
      Effect.sync(() => {
        const hadSome = waiting !== undefined && waiting.length > 0;
        waiting = undefined;
        onAway(true);
        if (hadSome) {
          lose();
        }
      }),
      PATIENCE,
    ),
  );
  const begin = Effect.andThen(
    FiberHandle.clear(patience),
    Effect.sync(() => {
      if (waiting === undefined) {
        onAway(false);
      }
      const kept = waiting ?? [];
      waiting = [];
      hasLost = false;
      isOpen = true;
      onOpen();
      for (const message of kept) {
        current?.send(message);
      }
    }),
  );
  const end = Effect.suspend(() => {
    if (!isOpen) {
      return Effect.void;
    }
    isOpen = false;
    return wait;
  });
  const Noted = Layer.effect(
    Socket.WebSocketConstructor,
    Effect.map(Socket.WebSocketConstructor, (connect) => (url, protocols) => {
      const connected = connect(url, protocols);
      current = connected;
      return connected;
    }),
  ).pipe(Layer.provide(Connector));
  const connected = Effect.gen(function* () {
    const socket = yield* Socket.makeWebSocket(addressOf(path));
    const { pull } = yield* socket.reader;
    yield* begin;
    yield* pull.pipe(
      Effect.map((messages) => messages.some(onMessage)),
      Effect.repeat({ until: (isLast) => isLast }),
      Effect.raceFirst(untilAway),
    );
  }).pipe(
    Effect.scoped,
    Effect.tapError(() => end),
  );
  yield* wait;
  yield* Effect.forkScoped(connected.pipe(Effect.retry(again), Effect.provide(Noted)));
  const sendNow = (message: string): boolean => {
    if (!isOpen || current?.readyState !== OPEN) {
      return false;
    }
    current.send(message);
    return true;
  };
  return {
    send: (message) => {
      if (sendNow(message)) {
        return;
      }
      if (waiting === undefined) {
        lose();
      } else {
        waiting.push(message);
      }
    },
    sendNow,
  } satisfies SocketHandle;
});

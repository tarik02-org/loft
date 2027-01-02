import { LoftRpcs } from "@loft/domain/LoftRpcs";
import type { PluginId } from "@loft/domain/Plugin";
import { pluginLine } from "@loft/domain/pluginLine";
import { SENT_AGAIN } from "@loft/domain/sentAgain";
import { byItself } from "@loft/utils/byItself";
import { QueryObserver } from "@tanstack/react-query";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as RpcClient from "effect/rpc/RpcClient";
import { RpcClientError } from "effect/rpc/RpcClientError";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";

import { authQuery, queryClient, toServer } from "#/connection/client.ts";
import { connection } from "#/connection/connection.ts";
import { countOutliving, fitsOutliving } from "#/connection/outliving.ts";
import { tellUnread } from "#/connection/place.ts";
import { sendingAgain } from "#/connection/sendingAgain.ts";
import { restingUnseen } from "#/connection/sight.ts";
import { addressOf, again, Connector } from "#/connection/socket.ts";
import { log, measure } from "#/telemetry/log.ts";
import { watched } from "#/telemetry/requests.ts";
import { tellingUnread } from "#/connection/unread.ts";

/** Waits while nobody is signed in: the server would refuse to connect. */
const signedIn = Effect.gen(function* () {
  const isIn = yield* Latch.make();
  const observer = new QueryObserver(queryClient, authQuery);
  const look = ({ data }: ReturnType<typeof observer.getCurrentResult>) => {
    if (data?.state === "signedIn") {
      isIn.openUnsafe();
    }
  };
  yield* Effect.acquireRelease(
    Effect.sync(() => observer.subscribe(look)),
    (leave) => Effect.sync(leave),
  );
  // It tells only of what changes from now on.
  look(observer.getCurrentResult());
  yield* isIn.await;
}).pipe(Effect.scoped);

/** A WebSocket to the server that opens once somebody is signed in, and again whenever it closes. */
const connect = RpcClient.makeProtocolSocket({ retryTransientErrors: true, retryPolicy: again }).pipe(
  Effect.provide(
    Layer.merge(
      Layer.provide(Socket.layerWebSocket(Effect.andThen(signedIn, addressOf("/api/rpc"))), Connector),
      RpcSerialization.layerJson,
    ),
  ),
);

export const connected = Latch.makeUnsafe();
/** Since when there is no connection, if there was one. */
let lostAt: number | undefined;
const hooks = {
  onConnect: Effect.andThen(
    connected.open,
    Effect.sync(() => {
      connection.setState({ isConnected: true, isOnline: true, hadOne: true, isFromLast: false });
      if (lostAt !== undefined) {
        measure("offline", performance.now() - lostAt);
        log.info("The connection to the server is back");
        lostAt = undefined;
      }
    }),
  ),
  onDisconnect: Effect.andThen(
    connected.close,
    Effect.sync(() => {
      connection.setState({ isConnected: false });
      if (lostAt === undefined) {
        lostAt = performance.now();
        log.info("The connection to the server was lost");
      }
    }),
  ),
};

/** The one connection of the page, for as long as that is there: for Loft and for all plugins. */
const socket = Effect.runSync(
  connect.pipe(
    Effect.provideService(RpcClient.ConnectionHooks, hooks),
    Effect.provideService(Scope.Scope, Scope.makeUnsafe()),
  ),
);

/** A plugin's part of the connection. */
export const partOf = (plugin: PluginId) => tellingUnread(watched(pluginLine(socket, plugin), plugin), tellUnread);

/** Asks the server. It lasts as long as the page. */
export const loft = Effect.runSync(
  Effect.gen(function* () {
    const line = yield* sendingAgain(tellingUnread(watched(socket), tellUnread), connected.await, SENT_AGAIN);
    const protocol = yield* restingUnseen(line, SENT_AGAIN);
    return yield* RpcClient.make(LoftRpcs).pipe(Effect.provideService(RpcClient.Protocol, protocol));
  }).pipe(Effect.provideService(Scope.Scope, Scope.makeUnsafe())),
);

/**
 * The same, but with a request of plain HTTP for each question, which goes on when the page closes. A WebSocket is over
 * then, and with it all that was asked over it.
 */
const loftOutliving = Effect.runSync(
  Effect.gen(function* () {
    const http = (yield* HttpClient.HttpClient).pipe(
      HttpClient.mapRequest(HttpClientRequest.prependUrl("/api/rpc")),
      // To be said of each request: it is looked for where one is made, and not where the client was.
      HttpClient.transform((answer, { body }) =>
        countOutliving(
          "contentLength" in body ? (body.contentLength ?? 0) : 0,
          Effect.provideService(answer, FetchHttpClient.RequestInit, { keepalive: true }),
        ),
      ),
    );
    return yield* RpcClient.make(LoftRpcs).pipe(
      Effect.provideServiceEffect(RpcClient.Protocol, RpcClient.makeProtocolHttp(toServer(http))),
    );
  }).pipe(
    // Read as a whole: the `fetch` of a native app has no streams, and each of these has one answer.
    Effect.provide([FetchHttpClient.layer, RpcSerialization.layerJson]),
    Effect.provideService(Scope.Scope, Scope.makeUnsafe()),
  ),
);

/** For what is sent as the page goes. One that does not fit may still make it over the connection that there is. */
export const loftFor = (payload: unknown): typeof loft => (fitsOutliving(payload) ? loftOutliving : loft);

export const isLost = Schema.is(RpcClientError);

const PAUSE = Duration.seconds(1);

/**
 * Follows a stream of the server for as long as it runs. The stream is asked for anew with each connection, so `stream`
 * has to say from where on. It is over when the server refuses it.
 */
export const following = <A, E>(
  stream: () => Stream.Stream<A, E | RpcClientError>,
  use: (value: A) => Effect.Effect<void>,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    for (;;) {
      const exit = yield* Effect.exit(
        Effect.suspend(() => Stream.runForEach(stream(), (value) => byItself(use(value)))),
      );
      const error = Option.getOrUndefined(Exit.findErrorOption(exit));
      if (error !== undefined && !isLost(error)) {
        return;
      }
      // Without an error, something broke in the server or it stops: both may pass.
      yield* error === undefined ? Effect.sleep(PAUSE) : connected.await;
    }
  });

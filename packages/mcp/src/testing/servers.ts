import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";
import { createServer, createTlsServer } from "@loft/utils/adapters/NodeHttp";
import { WebStandardStreamableHTTPServerTransport, createMcpHandler } from "@modelcontextprotocol/server";
import type { McpHandlerRequestOptions, McpServer } from "@modelcontextprotocol/server";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import type * as Socket from "effect/socket/Socket";

import { sent } from "../sent.ts";

/** One that breaks by a defect is a server that breaks. */
export type Handler = (request: Request) => Effect.Effect<Response>;

const answer = Effect.fnUntraced(function* (handler: Handler) {
  const asked = yield* HttpServerRequest.HttpServerRequest;
  // The scope is that of the request, and ends too when the client is gone.
  const request = yield* HttpServerRequest.toWeb(asked, { signal: yield* Effect.abortSignal });
  return sent(yield* Effect.interruptible(Effect.sandbox(Effect.suspend(() => handler(request)))));
});

/** A server that breaks is one that hangs up. */
const hangUp = Effect.map(HttpServerRequest.HttpServerRequest, (request) => {
  NodeHttpServerRequest.toServerResponse(request).destroy();
  return HttpServerResponse.empty();
});

const decodeMessage = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      method: Schema.optionalKey(Schema.String),
      id: Schema.optionalKey(Schema.Union([Schema.String, Schema.Finite])),
    }),
  ),
);

/** What a client sends, for servers that answer some of it on their own. */
export const messageOf = (request: Request) =>
  Effect.map(
    Effect.promise(() => request.clone().text()),
    decodeMessage,
  );

/** What becomes of a WebSocket at a path; nothing if none is taken there. */
type TakeSocket = (path: string, socket: Socket.Socket) => Effect.Effect<void, never, Scope.Scope>;

/** Serves on a free port of this machine until the scope ends. */
export const serve = Effect.fnUntraced(function* (
  makeHandler: (origin: string) => Handler,
  port = 0,
  takeSocket?: TakeSocket,
  /** Has it speak TLS, with this certificate. */
  tls?: { readonly key: string; readonly cert: string },
) {
  const listening = tls === undefined ? createServer() : createTlsServer(tls);
  /** Also those that became WebSockets, which the server forgets. */
  const taken = new Set<{ readonly destroy: () => void }>();
  listening.on("upgrade", (_request, socket) => taken.add(socket));
  // Its own scope closes last: with a WebSocket in it, it waits until the client is gone.
  const scope = yield* Scope.fork(yield* Effect.scope);
  const server = yield* NodeHttpServer.make(() => listening, {
    port,
    host: "127.0.0.1",
    disablePreemptiveShutdown: true,
  }).pipe(Scope.provide(scope));
  const origin = HttpServer.formatAddress(server.address).replace(/^http:/, tls === undefined ? "http:" : "https:");
  const answered = Effect.catch(answer(makeHandler(origin)), () => hangUp);
  yield* server
    .serve(
      takeSocket === undefined
        ? answered
        : Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) =>
            request.headers["upgrade"] === undefined
              ? answered
              : Effect.orDie(request.upgrade).pipe(
                  Effect.flatMap((socket) => takeSocket(request.url, socket)),
                  Effect.scoped,
                  Effect.as(HttpServerResponse.empty()),
                ),
          ),
    )
    .pipe(Scope.provide(scope));
  // Clients keep connections open, and nobody waits for them.
  yield* Effect.addFinalizer(() =>
    Effect.callback<void>((resume) => {
      listening.close(() => resume(Effect.void));
      listening.closeAllConnections();
      for (const socket of taken) {
        socket.destroy();
      }
    }),
  );
  return origin;
}, Effect.orDie);

/** The protocol of 2026-07-28, where each request stands for itself. */
export const modern = (
  makeServer: () => McpServer,
  requestOptions?: (request: Request) => McpHandlerRequestOptions,
) => {
  const handler = createMcpHandler(makeServer, { legacy: "reject", logger: {} });
  const serveIt: Handler = (request) => Effect.promise(() => handler.fetch(request, requestOptions?.(request)));
  return { handler, serve: serveIt };
};

/**
 * Opens once a client hears of what changes: newer ones ask for that, and older ones read a stream of their session.
 * What is told from then on reaches it.
 */
export const noticing = (serveIt: Handler) => {
  const isHeard = Latch.makeUnsafe();
  const handler: Handler = Effect.fnUntraced(function* (request) {
    const isAsking = request.method === "GET" || (yield* messageOf(request)).method === "subscriptions/listen";
    const response = yield* serveIt(request);
    if (isAsking && response.ok) {
      yield* isHeard.open;
    }
    return response;
  });
  return { handler, isHeard: isHeard.await };
};

/** The protocol of 2025-11-25, with a session for each client. */
export const legacy = (
  makeServer: () => McpServer,
): {
  readonly sessions: ReadonlyMap<string, { readonly server: McpServer }>;
  /** Knows no client any more, as after a restart. */
  readonly forget: () => void;
  readonly serve: Handler;
} => {
  const sessions = new Map<string, { transport: WebStandardStreamableHTTPServerTransport; server: McpServer }>();
  return {
    sessions,
    forget: () => sessions.clear(),
    serve: Effect.fnUntraced(function* (request: Request) {
      const known = sessions.get(request.headers.get("mcp-session-id") ?? "");
      if (known !== undefined) {
        return yield* Effect.promise(() => known.transport.handleRequest(request));
      }
      if (request.headers.has("mcp-session-id")) {
        return new Response(null, { status: 404 });
      }
      const server = makeServer();
      const transport: WebStandardStreamableHTTPServerTransport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: () => crypto.randomUUID(),
        onsessioninitialized: (id) => void sessions.set(id, { transport, server }),
        onsessionclosed: (id) => void sessions.delete(id),
      });
      yield* Effect.promise(() => server.connect(transport));
      return yield* Effect.promise(() => transport.handleRequest(request));
    }),
  };
};

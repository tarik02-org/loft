import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";
import { EnvironmentUnavailable } from "@loft/domain/Environment";
import { makePortSockets } from "@loft/utils/adapters/NodePortSocket";
import { PortClosed, PortLost } from "@loft/plugin/server/PortConnection";
import type { PortConnection } from "@loft/plugin/server/PortConnection";
import { createProxyServer } from "httpxy";
import { Agent } from "node:http";
import type { ClientRequestArgs, IncomingMessage, ServerResponse } from "node:http";
import type { Socket } from "node:net";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

/** Over SSH each connection is a process, and a dev server is asked for hundreds of files at once. */
const AT_ONCE = 32;
/** How long a connection is kept that nothing is asked over. */
const KEPT_MILLISECONDS = 10_000;

type NotPassed = PortClosed | PortLost | EnvironmentUnavailable;
const isKnown = Schema.is(Schema.Union([PortClosed, PortLost, EnvironmentUnavailable]));

interface Passed {
  /** Whose port it is, by its ID. */
  readonly environmentId: string;
  readonly port: number;
  /** Under which the page is known outside. */
  readonly origin: string;
  /** The cookie that is ours, and nobody else's to read. */
  readonly cookie: string;
}

type Connected = (error: Error | null, socket: Socket) => void;
type Connect = (environmentId: string, port: number, connected: Connected) => void;

/** Keeps connections to ports. The host that it is asked for is the ID of an environment. */
class PortAgent extends Agent {
  readonly #connect: Connect;

  constructor(connect: Connect) {
    super({ keepAlive: true, maxSockets: AT_ONCE, timeout: KEPT_MILLISECONDS });
    this.#connect = connect;
  }

  override createConnection({ host, port }: ClientRequestArgs, connected?: Connected) {
    if (connected !== undefined) {
      this.#connect(host ?? "", Number(port), connected);
    }
    return undefined;
  }
}

/** All cookies but ours. */
const withoutOurs = (header: string, name: string): string =>
  header
    .split(";")
    .filter((cookie) => cookie.split("=")[0]?.trim() !== name)
    .join(";")
    .trim();

/** Has the dev server hear what it knows from a browser on its own machine, and who really asked beside that. */
function readdress({ headers }: IncomingMessage, { port, origin, cookie }: Passed, isUpgrade: boolean) {
  const { host, protocol } = new URL(origin);
  headers["x-forwarded-host"] = host;
  headers["x-forwarded-proto"] = protocol.slice(0, -1);
  headers.host = `localhost:${port}`;
  const cookies = withoutOurs(headers.cookie ?? "", cookie);
  if (cookies === "") {
    delete headers.cookie;
  } else {
    headers.cookie = cookies;
  }
  if (isUpgrade) {
    // Dev servers let only their own pages in. Elsewhere this has to fit `x-forwarded-host`, as frameworks compare them.
    if (headers.origin === origin) {
      headers.origin = `http://localhost:${port}`;
    }
  } else {
    headers.connection = "keep-alive";
  }
}

/** The way back: what the dev server says to a browser on its own machine, for one outside. */
function answerOutside(answer: IncomingMessage, response: ServerResponse, { port, origin }: Passed) {
  const { headers } = answer;
  // Node reads answers that it refuses to write, and it does so where nobody catches that: Loft would end.
  if (answer.statusCode === undefined || answer.statusCode < 100) {
    answer.statusCode = 502;
  }
  answer.statusMessage = "";
  // The library passes none on.
  delete headers.trailer;
  headers["x-robots-tag"] = "noindex";
  const { location } = headers;
  const to = location === undefined ? null : URL.parse(location);
  if (
    to !== null &&
    ["http:", "https:"].includes(to.protocol) &&
    to.host === new URL(`http://localhost:${port}`).host
  ) {
    headers.location = `${origin}${to.pathname}${to.search}${to.hash}`;
  }
  // Both are of the connection to the dev server. How long that one keeps it, only our agent has to know: so it lets go
  // first, and no request is lost with a connection that is just being closed.
  const kept = headers["keep-alive"];
  if (kept !== undefined) {
    Object.defineProperty(headers, "keep-alive", { value: kept, enumerable: false });
  }
  // A server that gives over has said already that its own connection ends.
  headers.connection = response.getHeader("connection") === "close" ? "close" : "keep-alive";
}

/** Waits for the library, which answers by itself. `end` ends both sides. */
const passing = (start: () => Promise<void>, end: () => void) =>
  Effect.tryPromise({
    try: start,
    catch: (cause): NotPassed => (isKnown(cause) ? cause : new PortLost({ cause })),
  }).pipe(Effect.onInterrupt(() => Effect.sync(end)));

/** Passes requests on to ports of environments, as they are, and what comes back. Nothing is held up on its way. */
export const makePassing = Effect.fnUntraced(function* (
  connect: (
    environmentId: string,
    port: number,
  ) => Effect.Effect<PortConnection, PortClosed | EnvironmentUnavailable, Scope.Scope>,
) {
  const run = yield* FiberSet.makeRuntime();

  const socketOf = yield* makePortSockets();
  const socketTo = (environmentId: string, port: number) => socketOf(connect(environmentId, port));

  const agent = yield* Effect.acquireRelease(
    Effect.sync(
      () =>
        new PortAgent((environmentId, port, connected) => {
          run(
            Effect.match(socketTo(environmentId, port), {
              onSuccess: (socket) => {
                connected(null, socket);
              },
              onFailure: (error) => {
                // SAFETY: Node looks at the other one only where there is no error.
                connected(error, undefined as never);
              },
            }),
          );
        }),
    ),
    (made) =>
      Effect.sync(() => {
        made.destroy();
      }),
  );

  return Effect.fnUntraced(function* (passed: Passed) {
    const request = yield* HttpServerRequest.HttpServerRequest;
    // SAFETY: Loft's server speaks HTTP/1.1 alone, so both are what `node:http` makes.
    const message = NodeHttpServerRequest.toIncomingMessage(request) as IncomingMessage;
    const isUpgrade = message.headers.upgrade !== undefined;
    readdress(message, passed, isUpgrade);
    const target = { protocol: "http:", host: passed.environmentId, port: passed.port };
    const proxy = createProxyServer({ target, agent });
    if (isUpgrade) {
      const { socket } = message;
      yield* passing(
        () => proxy.ws(message, socket, {}),
        () => {
          socket.destroy();
        },
      );
    } else {
      // SAFETY: as above.
      const response = NodeHttpServerRequest.toServerResponse(request) as ServerResponse;
      if (message.headers.expect !== undefined) {
        delete message.headers.expect;
        response.writeContinue();
      }
      proxy.on("proxyRes", (answer) => {
        answerOutside(answer, response, passed);
      });
      yield* passing(
        () => proxy.web(message, response),
        () => {
          response.destroy();
        },
      );
    }
    // It was answered already.
    return HttpServerResponse.empty();
  });
});

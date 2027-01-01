import { Client, StreamableHTTPClientTransport, extractWWWAuthenticateParams } from "@modelcontextprotocol/client";
import type {
  ClientOptions,
  FetchLike,
  JSONRPCMessage,
  StreamableHTTPClientTransportOptions,
  Transport,
  jsonSchemaValidator,
} from "@modelcontextprotocol/client";
import { EventsClientExtension } from "@modelcontextprotocol/client/ext/events";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { makeCalls } from "./calls.ts";
import { toolListOf, toolResultOf } from "./content.ts";
import { askOf } from "./elicitation.ts";
import { limitedFetch, makeGuardedFetch } from "./guardedFetch.ts";
import type { PrivateHosts } from "./guardedFetch.ts";
import type { McpAuthorization } from "./McpAuthorization.ts";
import type { McpChange, McpConnection, McpOnAsk } from "./McpConnection.ts";
import { McpSignInNeeded, McpUnreachable } from "./McpError.ts";
import type { McpError } from "./McpError.ts";
import { makeEvents } from "./events.ts";
import { defaultLimits } from "./McpLimits.ts";
import type { McpLimits } from "./McpLimits.ts";
import { PipeTransport } from "./pipes.ts";
import type { StartMcpProgram } from "./pipes.ts";
import { makeSkills } from "./skills.ts";
import { retries } from "./retries.ts";
import { Carried, fromSdk, mcpErrorOf, readSdk, toSdk } from "./sdk.ts";
import { cleanLine, cleanText } from "./untrusted.ts";

export interface McpConnectOptions {
  /** What the person calls the server. Its questions come in this name, not in the one it gives itself. */
  readonly name: string;
  /**
   * Answers what servers of 2025 ask while a call waits; newer ones end the call with `InputRequired` instead. Without
   * it, such questions are declined.
   */
  readonly onAsk?: McpOnAsk;
  readonly limits?: Partial<McpLimits>;
}

export interface McpHttpOptions extends McpConnectOptions {
  readonly url: string;
  readonly authorization?: McpAuthorization;
  /**
   * Hosts that may be in a private network or speak without TLS, such as the server's own if the person entered it so.
   * The server cannot lead us to any other: neither by a redirect nor by a name that points there.
   */
  readonly privateHosts?: PrivateHosts;
  /** Asks from somewhere else than this machine. Whoever gives it says itself where that may lead. */
  readonly ask?: McpAsk;
}

export type McpAsk = (...request: Parameters<FetchLike>) => Effect.Effect<Response, McpError>;

export interface McpProgramOptions extends McpConnectOptions {
  readonly start: StartMcpProgram;
}

const CLIENT = { name: "loft", version: "1.0.0" };

/** Of a list, so that one without an end is not read for ever. */
const MAX_PAGES = 32;

/**
 * Lets all results through. The schema and the result are both the server's, so a match proves nothing, and a hostile
 * pattern in one can take for ever to match the other, which stops the whole process.
 */
const noValidator: jsonSchemaValidator = {
  // SAFETY: nobody relies on this type; what we read of a result is decoded as JSON.
  getValidator: () => (input) => ({ valid: true, data: input as never, errorMessage: undefined }),
};

/** Without this, a call whose answer breaks off would wait until its time is up: the SDK tells of it, but goes on. */
class HttpTransport extends StreamableHTTPClientTransport {
  private readonly faultOf: () => Carried;
  constructor(url: URL, options: StreamableHTTPClientTransportOptions, faultOf: () => Carried) {
    super(url, options);
    this.faultOf = faultOf;
  }
  override send(
    message: JSONRPCMessage | Array<JSONRPCMessage>,
    options?: Parameters<StreamableHTTPClientTransport["send"]>[1],
  ): Promise<void> {
    if (Array.isArray(message) || !("method" in message) || !("id" in message)) {
      return super.send(message, options);
    }
    const { id } = message;
    return super.send(message, {
      ...options,
      onRequestStreamEnd:
        options?.onRequestStreamEnd ??
        // An answer that came before makes this one of an unknown request, which the SDK passes over.
        (() => {
          const data = this.faultOf();
          this.onmessage?.({ jsonrpc: "2.0", id, error: { code: 0, message: data.message, data } });
        }),
    });
  }
}

/** Remembers what the SDK reports besides, which is where it says why a stream broke off. */
class ReportingClient extends Client {
  private fault: Carried | undefined;
  override onerror = (error: Error): void => {
    this.fault = new Carried({ error: mcpErrorOf(error) });
    this.forgetSoon();
  };
  /** The SDK ends the stream in the same go as it reports, so a stream that ends later has another reason. */
  private forgetSoon(): void {
    void Promise.resolve().then(() => (this.fault = undefined));
  }
  faultNow(): Carried {
    return (
      this.fault ?? new Carried({ error: new McpUnreachable({ reason: "Closed", detail: "the answer broke off" }) })
    );
  }
}

interface Session {
  readonly client: ReportingClient;
  readonly events: EventsClientExtension;
  readonly limits: McpLimits;
}

const makeSession = (options: McpConnectOptions, mode: "auto" | "legacy" = "auto"): Session => {
  const limits = { ...defaultLimits, ...options.limits };
  const events = new EventsClientExtension();
  const clientOptions: ClientOptions = {
    capabilities: { elicitation: { form: {}, url: {} } },
    extensions: [events],
    versionNegotiation: { mode, probe: { timeoutMs: limits.answerMs } },
    inputRequired: { autoFulfill: false },
    listMaxPages: MAX_PAGES,
    jsonSchemaValidator: noValidator,
    logger: {},
  };
  return { client: new ReportingClient(CLIENT, clientOptions), events, limits };
};

/** Calls the server and makes what is known of it into a connection. */
const openConnection = Effect.fn("McpConnection.open")(function* (
  options: McpConnectOptions,
  session: Session,
  transport: Transport,
) {
  const { client, limits } = session;
  const run = toSdk(yield* Effect.context());
  const calls = makeCalls({
    from: options.name,
    limits,
    ...(options.onAsk === undefined ? {} : { onAsk: options.onAsk }),
  });
  client.setRequestHandler("elicitation/create", (request, context) =>
    run(calls.answerLive(askOf(options.name, request.params)), context.mcpReq.signal),
  );

  const listeners = new Set<(change: McpChange) => void>();
  /** Whether the tools may have changed while nobody listened, so that what is cached of them cannot be trusted. */
  let isStale = false;
  const tell = (change: McpChange) => {
    for (const listener of listeners) {
      listener(change);
    }
  };
  client.setNotificationHandler("notifications/tools/list_changed", () => tell("Tools"));
  client.setNotificationHandler("notifications/resources/list_changed", () => tell("Resources"));

  yield* Effect.addFinalizer(() => Effect.promise(() => client.close().catch(() => {})));
  yield* fromSdk((signal) => client.connect(transport, { signal, timeout: limits.answerMs }));

  const capabilities = client.getServerCapabilities();
  const told: ReadonlyArray<McpChange> = [
    ...(capabilities?.tools?.listChanged === true ? ["Tools" as const] : []),
    ...(capabilities?.resources?.listChanged === true ? ["Resources" as const] : []),
  ];

  /** Newer servers tell of changes only for as long as somebody asks them to. */
  const listen = Effect.gen(function* () {
    const subscription = yield* Effect.acquireRelease(
      fromSdk((signal) =>
        client.listen(
          {
            toolsListChanged: told.includes("Tools"),
            resourcesListChanged: told.includes("Resources"),
          },
          { signal, timeout: limits.answerMs },
        ),
      ),
      (open) => Effect.promise(() => open.close().catch(() => {})),
    );
    yield* Effect.promise(() => subscription.closed);
    isStale = true;
    for (const change of told) {
      tell(change);
    }
    return yield* new McpUnreachable({ reason: "Closed", detail: "it stopped to tell of changes" });
  }).pipe(Effect.scoped, Effect.retry({ schedule: retries, while: ({ _tag }) => _tag === "McpUnreachable" }));

  const changes = Stream.suspend(() => {
    const pending = new Set<McpChange>();
    return Stream.callback<void, McpError>(
      Effect.fnUntraced(function* (queue) {
        const listener = (change: McpChange) => {
          pending.add(change);
          Queue.offerUnsafe(queue, undefined);
        };
        yield* Effect.acquireRelease(
          Effect.sync(() => listeners.add(listener)),
          () => Effect.sync(() => listeners.delete(listener)),
        );
        return yield* client.getProtocolEra() === "modern" ? listen : Effect.never;
      }),
      // One wake-up is enough for all that is pending, so a server that repeats itself fills nothing.
      { bufferSize: 1, strategy: "dropping" },
    ).pipe(
      Stream.flatMap(() => {
        const news = [...pending];
        pending.clear();
        return Stream.fromIterable(news);
      }),
    );
  });

  const version = client.getServerVersion();
  const connection: McpConnection = {
    server: {
      name: cleanLine(version?.title ?? version?.name ?? ""),
      version: cleanLine(version?.version ?? ""),
      instructions: cleanText(client.getInstructions() ?? ""),
      protocolVersion: client.getNegotiatedProtocolVersion() ?? "",
      capabilities: Object.keys(capabilities ?? {}).map(cleanLine),
    },
    tools: Effect.suspend(() => {
      const wasStale = isStale;
      isStale = false;
      return fromSdk((signal) =>
        client.listTools(undefined, { signal, timeout: limits.answerMs, cacheMode: wasStale ? "refresh" : "use" }),
      ).pipe(
        Effect.flatMap(({ tools }) => readSdk(() => toolListOf(tools))),
        Effect.onError(() =>
          Effect.sync(() => {
            isStale ||= wasStale;
          }),
        ),
      );
    }),
    callTool: (name, input, callOptions) =>
      calls.interactive(
        (continuation, sent) => client.callTool({ name, arguments: { ...input }, ...continuation }, sent),
        toolResultOf,
        callOptions,
      ),
    changes: told.length === 0 ? Stream.empty : changes,
    skills: makeSkills(client, limits),
    events: makeEvents(client, session.events, limits),
  };
  return connection;
});

const SESSION_HEADER = "mcp-session-id";

/** Nobody reads the rest of it. */
const discard = (response: Response) =>
  // BOUNDARY: Cancelling an unread body must not block token renewal or hide the refusal.
  Effect.ignore(Effect.tryPromise(() => response.body?.cancel() ?? Promise.resolve()));

/** Adds what the server wants to be sent, and makes a refusal of it one of our errors. */
const makeAuthorizedFetch = (
  server: URL,
  authorization: McpAuthorization | undefined,
  guardedFetch: FetchLike,
  run: ReturnType<typeof toSdk<never>>,
): FetchLike => {
  const answer = Effect.fnUntraced(function* (...[url, init]: Parameters<FetchLike>) {
    const isServer = new URL(url).origin === server.origin;
    // What it throws goes through as it is: the SDK looks at it. The signal is the SDK's, for the body too.
    const send = (extra: { readonly [name: string]: string }) =>
      Effect.promise(() => {
        const headers = new Headers(init?.headers);
        for (const [name, value] of Object.entries(extra)) {
          headers.set(name, value);
        }
        return guardedFetch(url, { ...init, headers });
      });
    const sent = authorization === undefined || !isServer ? {} : yield* authorization.headers;
    let response = yield* send(sent);
    if (response.status === 401 && authorization?.renew !== undefined && isServer) {
      yield* discard(response);
      const renewed = yield* authorization.renew(sent).pipe(
        // The server's own answer says more of the sign-in it wants.
        Effect.catchTag("McpSignInNeeded", () => Effect.succeed(null)),
      );
      response = renewed === null ? response : yield* send(renewed);
    }
    if (response.status === 401 || response.status === 403) {
      const { scope, error, resourceMetadataUrl } = extractWWWAuthenticateParams(response);
      yield* discard(response);
      const refusal = error === "insufficient_scope" ? "Scope" : "Forbidden";
      return yield* new McpSignInNeeded({
        reason: response.status === 401 ? "Unauthorized" : refusal,
        scope: scope ?? null,
        resourceMetadataUrl: resourceMetadataUrl?.href ?? null,
      });
    }
    if (response.status === 404 && new Headers(init?.headers).has(SESSION_HEADER)) {
      return yield* new McpUnreachable({ reason: "Ended", detail: "the server ended the session" });
    }
    return response;
  });
  return (url, init) => run(answer(url, init), init?.signal);
};

const decodeRequest = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ method: Schema.String })));

const isListRequest = (body: string | undefined): boolean =>
  Option.exists(decodeRequest(body), ({ method }) => method.endsWith("/list"));

/** Connects to a server over Streamable HTTP. */
export const connectHttp = Effect.fn("connectHttp")(function* (options: McpHttpOptions) {
  const url = URL.parse(options.url);
  if (url === null) {
    return yield* new McpUnreachable({ reason: "Network", detail: "its address is not a URL" });
  }
  const session = makeSession(options);
  const maxBytesOf = (body: string | undefined) =>
    isListRequest(body) ? session.limits.maxListBytes : session.limits.maxBytes;
  const { ask } = options;
  const run = toSdk(yield* Effect.context());
  const guardedFetch =
    ask === undefined
      ? yield* makeGuardedFetch({ privateHosts: options.privateHosts ?? [], maxBytesOf })
      : limitedFetch((to, init) => run(ask(to, init), init?.signal), maxBytesOf);
  const transport = new HttpTransport(
    url,
    { fetch: makeAuthorizedFetch(url, options.authorization, guardedFetch, run) },
    () => session.client.faultNow(),
  );
  const connection = yield* openConnection(options, session, transport);
  yield* Effect.addFinalizer(() =>
    // Only servers of 2025 have sessions, and one that is not ended goes away by itself.
    Effect.ignore(
      Effect.timeoutOption(
        fromSdk(() => transport.terminateSession()),
        "2 seconds",
      ),
    ),
  );
  return connection;
});

/** Starts a program once, and speaks with it. */
const startOnce = Effect.fn("connectProgram.startOnce")(function* (
  options: McpProgramOptions,
  mode: "auto" | "legacy",
) {
  const session = makeSession(options, mode);
  const run = toSdk(yield* Effect.context());
  const early: Array<Uint8Array> = [];
  let take = (bytes: Uint8Array) => {
    early.push(bytes);
  };
  const program = yield* options.start((bytes) => {
    take(bytes);
  });
  const encoder = new TextEncoder();
  const transport = new PipeTransport({
    maxBytes: session.limits.maxBytes,
    write: (text) => run(program.write(encoder.encode(text))),
  });
  take = (bytes) => {
    transport.take(bytes);
  };
  early.forEach(take);
  yield* Effect.forkScoped(
    Effect.map(program.ended, (why) => {
      transport.end(why);
    }),
  );
  return yield* openConnection(options, session, transport);
});

const hasEnded = (error: McpError) =>
  error._tag === "McpUnreachable" && (error.reason === "Closed" || error.reason === "Ended");

/** Connects to a program, which is ended with the scope. */
export const connectProgram = Effect.fn("connectProgram")(function* (options: McpProgramOptions) {
  const outer = yield* Effect.scope;
  const once = Effect.fnUntraced(function* (mode: "auto" | "legacy") {
    const own = yield* Scope.fork(outer);
    return yield* startOnce(options, mode).pipe(
      Scope.provide(own),
      Effect.onError(() => Scope.close(own, Exit.void)),
    );
  });
  return yield* once("auto").pipe(
    // Some of before 2026 end at the first word that they do not know, and that is the one by which newer ones are told.
    Effect.catchIf(hasEnded, () => once("legacy")),
    Effect.catchTag("McpUnreachable", (error) =>
      Effect.fail(error.reason === "Ended" ? new McpUnreachable({ reason: "Closed", detail: error.detail }) : error),
    ),
  );
});

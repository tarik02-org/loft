import * as UrlPath from "@loft/utils/UrlPath";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Sse from "effect/encoding/Sse";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

// OpenCode's server, as far as Loft asks it. Never `/api/credential`: that answers with the keys and tokens of the person.

const Tokens = Schema.Struct({
  input: Schema.Finite,
  output: Schema.Finite,
  reasoning: Schema.Finite,
  cache: Schema.Struct({ read: Schema.Finite, write: Schema.Finite }),
});
export type Tokens = typeof Tokens.Type;
const Trouble = Schema.Struct({
  type: Schema.String,
  message: Schema.String,
  status: Schema.optionalKey(Schema.Finite),
  /** Where the service has said when it goes on. */
  retryAfterMs: Schema.optionalKey(Schema.Finite),
});
export type Trouble = typeof Trouble.Type;

/** `status` is `streaming`, `running`, `completed` or `error`; the input is a text until all of it is there. */
const ToolPart = Schema.Struct({
  type: Schema.Literal("tool"),
  id: Schema.String,
  name: Schema.String,
  state: Schema.Struct({
    status: Schema.String,
    input: Schema.Union([Schema.String, Schema.Record(Schema.String, Schema.Json)]),
    content: Schema.optionalKey(Schema.Array(Schema.Struct({ text: Schema.optionalKey(Schema.String) }))),
    error: Schema.optionalKey(Trouble),
  }),
});
export type ToolPart = typeof ToolPart.Type;
const Assistant = Schema.Struct({
  type: Schema.Literal("assistant"),
  id: Schema.String,
  time: Schema.Struct({
    created: Schema.Finite,
    streamed: Schema.optionalKey(Schema.Finite),
    completed: Schema.optionalKey(Schema.Finite),
  }),
  content: Schema.Array(
    Schema.Union([Schema.Struct({ type: Schema.Literals(["text", "reasoning"]), text: Schema.String }), ToolPart]),
  ),
  finish: Schema.optionalKey(Schema.String),
  tokens: Schema.optionalKey(Tokens),
  error: Schema.optionalKey(Trouble),
});
export type Assistant = typeof Assistant.Type;
/** The end of a turn. `outcome` is `succeeded`, `interrupted` or `failed`. */
const Idle = Schema.Struct({ type: Schema.Literal("idle"), id: Schema.String, outcome: Schema.String });
const Summary = Schema.Struct({
  type: Schema.Literal("compaction"),
  id: Schema.String,
  status: Schema.String,
  summary: Schema.optionalKey(Schema.String),
});
const KNOWN = new Set(["assistant", "idle", "compaction"]);
/** Of all others only the name counts: that of a user's is how Loft called it. */
const Other = Schema.Struct({
  type: Schema.String.check(Schema.makeFilter((type: string) => !KNOWN.has(type))),
  id: Schema.String,
});
const Message = Schema.Union([Assistant, Idle, Summary, Other]);
export type Message = typeof Message.Type;
const Messages = Schema.Struct({
  data: Schema.Array(Message),
  cursor: Schema.optionalKey(Schema.Struct({ next: Schema.optionalKey(Schema.NullOr(Schema.String)) })),
});

const Event = Schema.fromJsonString(
  Schema.Struct({
    type: Schema.String,
    data: Schema.optionalKey(
      Schema.Struct({
        sessionID: Schema.optionalKey(Schema.String),
        assistantMessageID: Schema.optionalKey(Schema.String),
        /** Of a call, where it is about one. */
        id: Schema.optionalKey(Schema.String),
        delta: Schema.optionalKey(Schema.Json),
        attempt: Schema.optionalKey(Schema.Finite),
        /** When it tries again, in milliseconds since the epoch. */
        at: Schema.optionalKey(Schema.Finite),
        error: Schema.optionalKey(Trouble),
      }),
    ),
  }),
);
export type Event = typeof Event.Type;
const decodeEvent = Schema.decodeUnknownOption(Event);

const Model = Schema.Struct({
  id: Schema.NonEmptyString,
  providerID: Schema.NonEmptyString,
  name: Schema.String,
  /** Whose it is, where another service offers it. */
  canonical: Schema.optionalKey(Schema.String),
  enabled: Schema.optionalKey(Schema.Boolean),
  capabilities: Schema.optionalKey(Schema.Struct({ tools: Schema.optionalKey(Schema.Boolean) })),
  variants: Schema.optionalKey(Schema.Array(Schema.Struct({ id: Schema.String }))),
});
export type Model = typeof Model.Type;
const listOf = <Item extends Schema.Top>(item: Item) => Schema.Struct({ data: Schema.Array(item) });
const Named = Schema.Struct({ data: Schema.Struct({ id: Schema.String }) });

/** What a model is there: the first part of its name is whose. */
export interface ModelRef {
  readonly providerID: string;
  readonly id: string;
  /** How hard it thinks. */
  readonly variant?: string;
}

/** It did not answer, or not as it should. With a status it was the server that refused. */
export class ApiFailed extends Schema.TaggedError<ApiFailed>()("ApiFailed", {
  operation: Schema.String,
  status: Schema.optionalKey(Schema.Finite),
  /** It may only have too much to do. */
  isLate: Schema.optionalKey(Schema.Literal(true)),
  cause: Schema.Defect(),
}) {}

/** The server is not there, or stops, which it says itself. */
export const isAway = ({ status }: ApiFailed): boolean => status === undefined || status >= 500;
export const isGone = ({ status }: ApiFailed): boolean => status === 404;

const LONGEST = Duration.seconds(30);
/** A turn may have many steps, and mostly it is the last of them that is new. */
const PAGE = 40;

const timed = <A>(operation: string, effect: Effect.Effect<A, ApiFailed>) =>
  Effect.timeoutOrElse(effect, {
    duration: LONGEST,
    orElse: () =>
      Effect.fail(new ApiFailed({ operation, isLate: true, cause: new Error("It took too long to respond") })),
  });
const post = (path: string, body: Schema.Json = {}) =>
  HttpClientRequest.post(path).pipe(HttpClientRequest.bodyJsonUnsafe(body));
/** A folder has a configuration of its own there. */
const at = (directory: string) => HttpClientRequest.setUrlParam("location[directory]", directory);
const of = (session: string, path = "") => UrlPath.make`/session/${session}${UrlPath.raw(path)}`;

/** One server, at a port of its host. */
export const makeApi = (http: HttpClient.HttpClient, port: number, password: string) => {
  const client = http.pipe(
    HttpClient.mapRequest((request) =>
      request.pipe(
        HttpClientRequest.prependUrl(`http://127.0.0.1:${port}/api`),
        HttpClientRequest.basicAuth("opencode", password),
      ),
    ),
  );
  const ask = Effect.fnUntraced(function* (operation: string, request: HttpClientRequest.HttpClientRequest) {
    const response = yield* client
      .execute(request)
      .pipe(Effect.catchTag("HttpClientError", (cause) => new ApiFailed({ operation, cause })));
    return yield* HttpClientResponse.matchStatus(response, {
      "2xx": (answer) => Effect.succeed(answer),
      "3xx": (answer) => Effect.succeed(answer),
      orElse: Effect.fnUntraced(function* ({ status, text }) {
        const said = yield* Effect.orElseSucceed(text, () => "");
        const cause = new Error(`It answered ${status}: ${said.slice(0, 500)}`);
        return yield* new ApiFailed({ operation, status, cause });
      }),
    });
  });
  const told = <S extends Schema.ConstraintDecoder<unknown>>(
    operation: string,
    request: HttpClientRequest.HttpClientRequest,
    schema: S,
  ): Effect.Effect<S["Type"], ApiFailed, S["DecodingServices"]> =>
    ask(operation, request).pipe(
      Effect.flatMap((response) =>
        Effect.catchTag(
          HttpClientResponse.schemaBodyJson(schema)(response),
          ["HttpClientError", "SchemaError"],
          (cause) => new ApiFailed({ operation, cause }),
        ),
      ),
      (effect) => timed(operation, effect),
    );
  const done = (operation: string, request: HttpClientRequest.HttpClientRequest) =>
    timed(operation, Effect.asVoid(ask(operation, request)));

  return {
    /** Whether it is ours: another password is refused. */
    greet: done("greet", HttpClientRequest.get("/session?limit=1")),
    create: (directory: string, model: ModelRef, agent: string) =>
      Effect.map(
        told("create", post("/session", { agent, model: { ...model }, location: { directory } }), Named),
        ({ data }) => data.id,
      ),
    /** All since one of them, the first one first; without it all there are. */
    messagesSince: Effect.fnUntraced(function* (session: string, since: string | undefined) {
      const found: Array<Message> = [];
      let cursor: string | undefined;
      do {
        const page = yield* told(
          "read",
          HttpClientRequest.get(of(session, "/message")).pipe(
            HttpClientRequest.setUrlParams(cursor === undefined ? { limit: `${PAGE}` } : { limit: `${PAGE}`, cursor }),
          ),
          Messages,
        );
        for (const message of page.data) {
          if (message.id === since) {
            return found.toReversed();
          }
          found.push(message);
        }
        cursor = page.data.length < PAGE ? undefined : (page.cursor?.next ?? undefined);
      } while (cursor !== undefined);
      return found.toReversed();
    }),
    /** Goes to the agent now, also into the middle of its turn. The same one again changes nothing. */
    prompt: (session: string, message: { readonly id: string; readonly text: string; readonly files: Schema.Json }) =>
      done("prompt", post(of(session, "/prompt"), { ...message, delivery: "steer" })),
    /** Takes a message back that the agent has not read. It refuses that once it has. */
    takeBack: (session: string, message: string) =>
      done("take back", HttpClientRequest.delete(of(session, UrlPath.make`/inbox/${message}`))),
    interrupt: (session: string) => done("stop", post(of(session, "/interrupt"))),
    useModel: (session: string, model: ModelRef) =>
      done("choose", post(of(session, "/model"), { model: { ...model } })),
    remove: (session: string) => done("forget", HttpClientRequest.delete(of(session))),
    /** Those that work now. */
    active: Effect.map(
      told(
        "look",
        HttpClientRequest.get("/session/active"),
        Schema.Struct({ data: Schema.Record(Schema.String, Schema.Json) }),
      ),
      ({ data }) => new Set(Object.keys(data)),
    ),
    /**
     * What the agent of a folder is described as, by which it is known whether a new configuration counts. OpenCode reads
     * it by itself once it has changed. Never `/api/location/reload`: that ends what goes on in all other folders.
     */
    described: (directory: string, agent: string) =>
      told(
        "configure",
        HttpClientRequest.get(UrlPath.make`/agent/${agent}`).pipe(at(directory)),
        Schema.Struct({ data: Schema.Struct({ description: Schema.optionalKey(Schema.NullOr(Schema.String)) }) }),
      ).pipe(
        Effect.map(({ data }) => data.description ?? undefined),
        Effect.catchTag("ApiFailed", (error) => (isGone(error) ? Effect.undefined : Effect.fail(error))),
      ),
    /** Whether it has the list of tools of a server of MCP. It knows the agent of a folder before that. */
    hasToolsOf: (directory: string, server: string) =>
      Effect.map(
        told(
          "tools",
          HttpClientRequest.get("/mcp").pipe(at(directory)),
          listOf(Schema.Struct({ name: Schema.String, status: Schema.Struct({ status: Schema.String }) })),
        ),
        ({ data }) => data.some(({ name, status }) => name === server && status.status === "connected"),
      ),
    models: (directory: string) =>
      Effect.map(
        told("models", HttpClientRequest.get("/model").pipe(at(directory)), listOf(Model)),
        ({ data }) => data,
      ),
    /** The services that somebody has signed in to. */
    signedInTo: (directory: string) =>
      Effect.map(
        told(
          "accounts",
          HttpClientRequest.get("/integration").pipe(at(directory)),
          listOf(
            Schema.Struct({
              id: Schema.String,
              name: Schema.String,
              connections: Schema.Array(Schema.Struct({ type: Schema.String })),
            }),
          ),
        ),
        ({ data }) => data.filter(({ connections }) => connections.length > 0),
      ),
    /** What happens in all of its sessions, from now on. */
    events: Stream.unwrap(
      Effect.map(ask("listen", HttpClientRequest.get("/event")), (response) =>
        response.stream.pipe(
          Stream.decodeText(),
          Stream.pipeThroughChannel(Sse.decode()),
          Stream.catchTag(["HttpClientError", "Retry", "SseError"], (cause) =>
            Stream.fail(new ApiFailed({ operation: "listen", cause })),
          ),
          Stream.flatMap(({ data }) =>
            Option.match(decodeEvent(data), { onNone: () => Stream.empty, onSome: Stream.succeed }),
          ),
        ),
      ),
    ),
  };
};
export type Api = ReturnType<typeof makeApi>;
export const isStrange = ({ status }: ApiFailed): boolean => status === 401 || status === 403;

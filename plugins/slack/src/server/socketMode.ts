import { pauseBeforeReconnect } from "@loft/plugin-chat/contract/pauseBeforeReconnect";
import * as JsonText from "@loft/utils/JsonText";
import type { CredentialMissing } from "@loft/plugin/server/Keychain";
import type { ChatError } from "effect/chat/ChatError";
import type { NotAccepted } from "effect/chat/ChatHandler";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";

// Slack's Socket Mode: Loft opens a WebSocket, and Slack sends over it what it would send to an address. Slack ends each
// connection after some hours, and says so shortly before.

const Hello = Schema.Struct({
  type: Schema.Literal("hello"),
  connection_info: Schema.optionalKey(Schema.Struct({ app_id: Schema.optionalKey(Schema.String) })),
});
const Leave = Schema.Struct({ type: Schema.Literal("disconnect"), reason: Schema.optionalKey(Schema.String) });
export const Envelope = Schema.Struct({
  envelope_id: Schema.NonEmptyString,
  type: Schema.String,
  payload: Schema.optionalKey(Schema.Json),
  accepts_response_payload: Schema.optionalKey(Schema.Boolean),
});
export type Envelope = typeof Envelope.Type;
const decodeFrame = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Union([Hello, Leave, Envelope])));

/** What Slack says when somebody has turned Socket Mode off. */
const TURNED_OFF = "link_disabled";
/** Slack says hello at once. */
const HELLO_WITHIN = "15 seconds";
/** For how long one that was replaced is still heard, if Slack does not end it. */
const LEFT_OPEN = "1 minute";
/** One that ends sooner is no sign that all is well, or it would be opened again without a pause. */
const STEADY_MS = 60_000;

/** Why there is no connection. */
export type Trouble =
  /** Slack does not let it be opened, or it broke. */
  | { readonly _tag: "Failed"; readonly error: ChatError | CredentialMissing | Socket.SocketError }
  | { readonly _tag: "Silent" }
  | { readonly _tag: "TurnedOff" }
  /** Its token is of another app than the bot's. */
  | { readonly _tag: "OtherApp" };

interface SocketMode {
  /** The address of a new connection, which is good once. */
  readonly open: Effect.Effect<string, ChatError | CredentialMissing>;
  readonly appId: string;
  /**
   * Is asked for one event after another, and for each press by itself. Slack hears that it is taken once this has
   * answered, together with the answer if there is one. If it fails, Slack hears nothing, and sends it again.
   */
  readonly take: (envelope: Envelope) => Effect.Effect<Schema.Json | undefined, NotAccepted>;
  readonly connected: Effect.Effect<void>;
  /** Answers whether only a person can do something about it. */
  readonly troubled: (trouble: Trouble) => Effect.Effect<boolean>;
}

type Ended = Trouble | { readonly _tag: "Renew" };

/** Hears Slack until it is interrupted. */
export const listenBySocket = Effect.fn("listenBySocket")(function* (options: SocketMode) {
  const { open, appId, take, connected, troubled } = options;
  const scope = yield* Effect.scope;
  /** What is to be done for events, of all connections, in the order in which they came. */
  const events = yield* Queue.unbounded<Effect.Effect<void>>();
  yield* Queue.take(events).pipe(Effect.flatten, Effect.forever, Effect.forkIn(scope));

  /** Reads one connection until it ends. */
  const read = Effect.fnUntraced(function* (ready: Deferred.Deferred<void>, leaving: Deferred.Deferred<Ended>) {
    const url = yield* open;
    const makeSocket = yield* Socket.WebSocketConstructor;
    const socket = yield* Socket.fromWebSocket(
      Effect.acquireRelease(
        Effect.sync(() => makeSocket(url)),
        (one) =>
          Effect.sync(() => {
            one.close(1000);
          }),
      ),
      // The address is good once. Else an answer would wait for this connection to come again, and all events behind it.
      { disableReconnects: true },
    );
    const reader = yield* socket.reader;
    const { write } = yield* socket.writer;
    const answer = (envelope: Envelope) =>
      take(envelope).pipe(
        Effect.flatMap((payload) =>
          write(
            JsonText.of({
              envelope_id: envelope.envelope_id,
              ...(payload === undefined || envelope.accepts_response_payload !== true ? {} : { payload }),
            }),
          ),
        ),
        // Slack sends it again then, and whoever took it knows it again.
        Effect.catchTags({ NotAccepted: () => Effect.void, SocketError: () => Effect.void }),
        Effect.catchDefect((defect) => Effect.logError("What Slack sent was not taken", { defect })),
      );
    for (;;) {
      for (const frame of yield* reader.pull) {
        const decoded = decodeFrame(typeof frame === "string" ? frame : new TextDecoder().decode(frame));
        if (Option.isNone(decoded)) {
          continue;
        }
        const said = decoded.value;
        if ("envelope_id" in said) {
          yield* said.type === "events_api"
            ? Queue.offer(events, answer(said))
            : // A press is to be answered within three seconds, whatever else there is to do.
              Effect.forkIn(answer(said), scope);
        } else if (said.type === "disconnect") {
          yield* Deferred.succeed(leaving, { _tag: said.reason === TURNED_OFF ? "TurnedOff" : "Renew" });
        } else {
          const app = said.connection_info?.app_id ?? appId;
          yield* app === appId ? Deferred.succeed(ready, undefined) : Deferred.succeed(leaving, { _tag: "OtherApp" });
        }
      }
    }
  }, Effect.scoped);

  const connect = Effect.gen(function* () {
    const ready = yield* Deferred.make<void>();
    const leaving = yield* Deferred.make<Ended>();
    const fiber = yield* Effect.forkIn(read(ready, leaving), scope);
    const broken = Effect.flatMap(Fiber.await(fiber), (exit): Effect.Effect<Ended> => {
      const error = Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : Option.none();
      return Option.isSome(error)
        ? Effect.succeed({ _tag: "Failed", error: error.value })
        : Effect.as(
            Effect.logError("A connection to Slack broke", {
              error: Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined,
            }),
            { _tag: "Silent" },
          );
    });
    return { ready: Deferred.await(ready), ended: Effect.raceFirst(Deferred.await(leaving), broken), fiber };
  });

  /** One that Slack will end is heard until then, as events may still come over it. */
  let last: Fiber.Fiber<unknown, unknown> | undefined;
  /** Hears one connection until it ends or Slack is about to end it, and answers why, and whether all was well for long. */
  const hear = Effect.gen(function* () {
    const { ready, ended, fiber } = yield* connect;
    const early = yield* Effect.raceFirst(
      Effect.as(ready, undefined),
      Effect.timeoutOrElse(ended, { duration: HELLO_WITHIN, orElse: () => Effect.succeed<Ended>({ _tag: "Silent" }) }),
    );
    if (early !== undefined) {
      yield* Fiber.interrupt(fiber);
      return { end: early, wasSteady: false };
    }
    const since = yield* Clock.currentTimeMillis;
    yield* connected;
    if (last !== undefined) {
      yield* Effect.forkIn(Effect.delay(Fiber.interrupt(last), LEFT_OPEN), scope);
    }
    last = fiber;
    const end = yield* ended;
    return { end, wasSteady: (yield* Clock.currentTimeMillis) - since >= STEADY_MS };
  });

  /** Since the last one that was steady. */
  let failures = 0;
  for (;;) {
    const { end, wasSteady } = yield* hear;
    failures = wasSteady ? 0 : failures;
    if (end._tag === "Renew" && wasSteady) {
      continue;
    }
    failures += 1;
    yield* pauseBeforeReconnect(failures, end._tag === "Renew" ? false : yield* troubled(end));
  }
});

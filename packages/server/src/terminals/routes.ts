import * as Terminal from "@loft/domain/Terminal";
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";

import { untilLedAway } from "../http/ledAway.ts";
import { Terminals } from "./Terminals.ts";

const decodeTerminalInput = Schema.decodeUnknownEffect(Schema.fromJsonString(Terminal.TerminalInput));
const encodeTerminalEnded = Schema.encodeEffect(Schema.fromJsonString(Terminal.TerminalEnded));

const openSocket = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const socket = yield* request.upgrade;
  return { writer: yield* socket.writer, pull: yield* Socket.readerString(socket) };
});

const answerSocketErrors = flow(
  Effect.scoped,
  Effect.catchTags({
    HttpServerError: () => Effect.succeed(HttpServerResponse.empty({ status: 400 })),
    NotFound: () => Effect.succeed(HttpServerResponse.empty({ status: 404 })),
    SchemaError: () => Effect.succeed(HttpServerResponse.empty({ status: 400 })),
    SocketError: () => Effect.succeed(HttpServerResponse.empty()),
  }),
);

/** A terminal's screen and keyboard: output in binary messages, an empty one after all from before, input as `TerminalInput`. */
export const terminalRoute = HttpRouter.add(
  "GET",
  "/api/terminals/:terminalId/socket",
  Effect.gen(function* () {
    const { terminalId } = yield* HttpRouter.schemaPathParams(Schema.Struct({ terminalId: Terminal.TerminalId }));
    const store = yield* Terminals;
    const { writer, pull } = yield* openSocket;
    const input = pull.pipe(
      Effect.flatMap(Effect.forEach((message) => decodeTerminalInput(message))),
      Effect.flatMap(Effect.forEach((message) => store.write(terminalId, message))),
      Effect.forever,
    );
    const output = store.watch(terminalId).pipe(
      Stream.runForEach((event) =>
        event._tag === "Ended"
          ? Effect.flatMap(Effect.orDie(encodeTerminalEnded(event)), writer.write)
          : writer.write(event._tag === "Output" ? event.bytes : new Uint8Array()),
      ),
      // The person closes an ended terminal, not the server.
      Effect.andThen(Effect.never),
    );
    // Either side ending, as by the browser leaving, ends both.
    return yield* Effect.raceFirst(input, output);
  }).pipe(untilLedAway, answerSocketErrors),
);

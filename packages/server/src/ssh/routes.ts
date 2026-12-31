import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";

import { Caller } from "../auth/Auth.ts";
import { OWN_PATH } from "../auth/ProgramSignIns.ts";
import { SshVisits } from "./SshVisits.ts";

/** Between the bytes of SSH. `Word` in `crates/cli/src/ssh/line.rs` is the same. */
const Word = Schema.Union([
  Schema.TaggedStruct("Said", { words: Schema.String }),
  Schema.TaggedStruct("Refused", { words: Schema.String }),
]);
const encodeWord = Schema.encodeEffect(Schema.fromJsonString(Word));

/** Only the program `loft` comes by here. */
const asking = Effect.map(Caller, ({ identity }) => (identity?._tag === "Token" ? identity : undefined));
const FORBIDDEN = HttpServerResponse.empty({ status: 403 });

const namesRoute = HttpRouter.add(
  "GET",
  `${OWN_PATH}/environments`,
  Effect.gen(function* () {
    const who = yield* asking;
    return who === undefined ? FORBIDDEN : HttpServerResponse.jsonUnsafe(yield* (yield* SshVisits).names(who));
  }),
);

const visitRoute = HttpRouter.add(
  "GET",
  `${OWN_PATH}/ssh/:environment`,
  Effect.gen(function* () {
    const { environment = "" } = yield* HttpRouter.params;
    const who = yield* asking;
    if (who === undefined) {
      return FORBIDDEN;
    }
    const visits = yield* SshVisits;
    const socket = yield* (yield* HttpServerRequest.HttpServerRequest).upgrade;
    const { write } = yield* socket.writer;
    const pull = yield* Socket.readerBytes(socket);
    const tell = (word: typeof Word.Type) => Effect.flatMap(Effect.orDie(encodeWord(word)), write);
    yield* visits
      .visit(who, environment, {
        came: Stream.fromPull(Effect.succeed(pull)),
        send: write,
        say: (words) => tell({ _tag: "Said", words }),
      })
      .pipe(
        Effect.catchTags({
          EnvironmentUnavailable: ({ message }) => tell({ _tag: "Refused", words: message }),
          Rejected: ({ detail }) => tell({ _tag: "Refused", words: detail }),
        }),
      );
    return HttpServerResponse.empty();
  }).pipe(
    Effect.scoped,
    Effect.catchTags({
      HttpServerError: () => Effect.succeed(HttpServerResponse.empty({ status: 400 })),
      // Whoever was at the other end has gone.
      SocketError: () => Effect.succeed(HttpServerResponse.empty()),
    }),
  ),
);

export const sshRoutes = Layer.mergeAll(namesRoute, visitRoute);

import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";

// What a launcher is asked from outside, by whoever may open its place in the person's folder: a line of JSON, and one
// back. Both sides may be of different versions, so nothing here changes, and something may be added.

const Ask = Schema.Union([
  Schema.TaggedStruct("Look", {}),
  /** A version that is whole in this folder is to take over, unless the one that runs is as new. */
  Schema.TaggedStruct("Take", { version: Schema.String, from: Schema.String }),
  Schema.TaggedStruct("Stop", {}),
]);
export type Ask = typeof Ask.Type;

const Now = Schema.TaggedStruct("Now", {
  version: Schema.String,
  built: Schema.NullOr(Schema.DateTimeUtcFromString),
  isWell: Schema.Boolean,
  isOnTrial: Schema.Boolean,
});
export type Now = typeof Now.Type;
const Answer = Schema.Union([
  Now,
  /** It has heard it. What comes of it, a later look tells. */
  Schema.TaggedStruct("Heard", {}),
  Schema.TaggedStruct("Refused", { why: Schema.String }),
]);
export type Answer = typeof Answer.Type;

const AskLine = Schema.fromJsonString(Ask);
const AnswerLine = Schema.fromJsonString(Answer);
const encodeAsk = Schema.encodeEffect(AskLine);
const decodeAsk = Schema.decodeUnknownEffect(AskLine);
const encodeAnswer = Schema.encodeEffect(AnswerLine);
const decodeAnswer = Schema.decodeUnknownEffect(AnswerLine);

/** No launcher answers there. */
export class NotThere extends Schema.TaggedError<NotThere>()("NotThere", {}) {}

const PATIENCE = "10 seconds";
/** Longer than any line, in characters. */
const LONGEST = 16_384;

const lineOf = Effect.fnUntraced(function* (pull: Effect.Success<ReturnType<typeof Socket.readerString>>) {
  let text = "";
  while (!text.includes("\n") && text.length < LONGEST) {
    text += (yield* pull).join("");
  }
  return text.slice(0, text.indexOf("\n"));
});

export const askLauncher = Effect.fn("askLauncher")(
  function* (control: string, ask: Ask) {
    const socket = yield* NodeSocket.makeNet({ path: control, openTimeout: PATIENCE });
    // It connects as somebody begins to read, and a writer waits for that.
    const pull = yield* Socket.readerString(socket);
    const { write } = yield* socket.writer;
    yield* write(`${yield* encodeAsk(ask)}\n`);
    return yield* decodeAnswer(yield* lineOf(pull));
  },
  Effect.scoped,
  Effect.timeout(PATIENCE),
  Effect.catchTags({
    SocketError: () => Effect.fail(new NotThere()),
    SchemaError: () => Effect.fail(new NotThere()),
    TimeoutError: () => Effect.fail(new NotThere()),
  }),
);

/** Answers there until the scope closes. */
export const serveControl = Effect.fn("serveControl")(function* <R>(
  control: string,
  answer: (ask: Ask) => Effect.Effect<Answer, never, R>,
) {
  const server = yield* NodeSocketServer.make({ path: control });
  yield* server
    .run((socket) =>
      Effect.gen(function* () {
        const pull = yield* Socket.readerString(socket);
        const { write } = yield* socket.writer;
        const answered = yield* answer(yield* decodeAsk(yield* lineOf(pull)));
        yield* write(`${yield* encodeAnswer(answered)}\n`);
      }).pipe(
        Effect.scoped,
        // Who has gone away, or says what this one does not know, is told nothing.
        Effect.ignore,
      ),
    )
    .pipe(Effect.forkScoped);
});

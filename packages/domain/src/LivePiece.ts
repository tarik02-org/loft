import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { AssistantItem, Live, RunningTool, ThreadEvent, ToolCall } from "./Thread.ts";

// What is live has the whole answer so far, and is told for each word or two. If all of it went over the wire each time,
// the bytes would grow with the square of the answer. So a text whose beginning was sent goes there as what is new in it.

/** All of a text, or what is new in one that was `had` long: its first `keep` characters stay, and `more` follows. */
const GrowingText = Schema.Union([
  Schema.String,
  Schema.Struct({ had: Schema.Int, keep: Schema.Int, more: Schema.String }),
]);
type GrowingText = typeof GrowingText.Type;

/** `Live` with such texts. The arguments of calls are one too, as JSON: an agent may write a long file in them. */
const LivePiece = Schema.Struct({
  ...Live.fields,
  partial: Schema.NullOr(
    Schema.Struct({
      ...AssistantItem.fields,
      text: GrowingText,
      thinking: GrowingText,
      toolCalls: Schema.Array(Schema.Struct({ ...ToolCall.fields, arguments: GrowingText })),
    }),
  ),
  tools: Schema.Array(Schema.Struct({ ...RunningTool.fields, output: GrowingText })),
});
type LivePiece = typeof LivePiece.Type;

const [Turns, , State] = ThreadEvent.members;
/** A `ThreadEvent` on the wire. */
export const ThreadNews = Schema.Union([Turns, Schema.TaggedStruct("Live", { live: LivePiece }), State]);
export type ThreadNews = typeof ThreadNews.Type;

/** A piece was meant for another beginning than there is, so something before it never came. */
export class PieceMissed extends Schema.TaggedError<PieceMissed>()("PieceMissed", {}) {
  override get message(): string {
    return "A piece of an answer did not come";
  }
}

/** By where they are in what is live. */
type Texts = ReadonlyMap<string, string>;

const encodeArguments = Schema.encodeSync(Schema.fromJsonString(ToolCall.fields.arguments));
const decodeArguments = Schema.decodeSync(Schema.fromJsonString(ToolCall.fields.arguments));

const sharedLength = (one: string, other: string): number => {
  if (other.startsWith(one)) {
    return one.length;
  }
  let length = 0;
  while (length < other.length && one.charCodeAt(length) === other.charCodeAt(length)) {
    length += 1;
  }
  return length;
};
const shortened = (before: string | undefined, now: string): GrowingText => {
  const keep = before === undefined ? 0 : sharedLength(before, now);
  return before === undefined || keep === 0 ? now : { had: before.length, keep, more: now.slice(keep) };
};
const grown = (before: string | undefined, piece: GrowingText): string | undefined => {
  if (typeof piece === "string") {
    return piece;
  }
  return before?.length === piece.had ? `${before.slice(0, piece.keep)}${piece.more}` : undefined;
};

/** For a follower who has these texts. */
const pieceOf = ({ partial, tools, ...live }: Live, before: Texts) => {
  const texts = new Map<string, string>();
  const text = (place: string, now: string) => {
    texts.set(place, now);
    return shortened(before.get(place), now);
  };
  const piece: LivePiece = {
    ...live,
    partial:
      partial === null
        ? null
        : {
            ...partial,
            text: text("text", partial.text),
            thinking: text("thinking", partial.thinking),
            toolCalls: partial.toolCalls.map((call) => ({
              ...call,
              arguments: text(`call ${call.callId}`, encodeArguments(call.arguments)),
            })),
          },
    tools: tools.map((tool) => ({ ...tool, output: text(`tool ${tool.callId}`, tool.output) })),
  };
  return { piece, texts };
};

/** The other way round; nothing if these are not the texts that the piece goes on from. */
const wholeOf = ({ partial, tools, ...piece }: LivePiece, before: Texts) => {
  const texts = new Map<string, string>();
  const missed: Array<string> = [];
  const text = (place: string, more: GrowingText) => {
    const now = grown(before.get(place), more);
    if (now === undefined) {
      missed.push(place);
    }
    texts.set(place, now ?? "");
    return now ?? "";
  };
  const said =
    partial === null
      ? null
      : {
          ...partial,
          text: text("text", partial.text),
          thinking: text("thinking", partial.thinking),
          toolCalls: partial.toolCalls.map((call) => ({
            ...call,
            arguments: text(`call ${call.callId}`, call.arguments),
          })),
        };
  const running = tools.map((tool) => ({ ...tool, output: text(`tool ${tool.callId}`, tool.output) }));
  if (missed.length > 0) {
    return undefined;
  }
  const live: Live = {
    ...piece,
    partial:
      said === null
        ? null
        : {
            ...said,
            toolCalls: said.toolCalls.map((call) =>
              Object.assign({}, call, { arguments: decodeArguments(call.arguments) }),
            ),
          },
    tools: running,
  };
  return { live, texts };
};

/** For one follower, from the beginning: so the first piece has all that is live by then. */
export const inPieces: <E, R>(events: Stream.Stream<ThreadEvent, E, R>) => Stream.Stream<ThreadNews, E, R> =
  Stream.mapAccum(
    (): Texts => new Map(),
    (before: Texts, event: ThreadEvent): readonly [Texts, ReadonlyArray<ThreadNews>] => {
      if (event._tag !== "Live") {
        return [before, [event]];
      }
      const { piece, texts } = pieceOf(event.live, before);
      return [texts, [{ _tag: "Live", live: piece }]];
    },
  );

/** At the other end of the wire. Whoever missed a piece has to follow anew, and gets all of it then. */
export const fromPieces: <E, R>(
  news: Stream.Stream<ThreadNews, E, R>,
) => Stream.Stream<ThreadEvent, E | PieceMissed, R> = Stream.mapAccumEffect(
  (): Texts => new Map(),
  (before: Texts, event: ThreadNews): Effect.Effect<readonly [Texts, ReadonlyArray<ThreadEvent>], PieceMissed> => {
    if (event._tag !== "Live") {
      return Effect.succeed([before, [event]]);
    }
    const whole = wholeOf(event.live, before);
    return whole === undefined
      ? Effect.fail(new PieceMissed({}))
      : Effect.succeed([whole.texts, [{ _tag: "Live", live: whole.live }]]);
  },
);

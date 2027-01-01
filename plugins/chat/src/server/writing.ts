import { ask } from "@loft/database/Store";
import { withPlainMentions } from "@loft/domain/Mention";
import type { Chat } from "effect/chat/Chat";
import type { Registry } from "effect/chat/ChatAdapter";
import type { ChatError } from "effect/chat/ChatError";
import type { ChatThread } from "effect/chat/ChatThread";
import * as ChatThreads from "effect/chat/ChatThread";
import * as ChatMarkdown from "effect/chat/ChatMarkdown";
import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { identity } from "effect/Function";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import type { ChatConnection } from "../contract/Connections.ts";
import { makeCalling, withOnly } from "./calling.ts";
import { ChatStore } from "./ChatStore.ts";
import { messageOf, quotationOf } from "./forwarding.ts";
import type { Line } from "./lines.ts";
import { openBelow } from "./openBelow.ts";
import { sentFrom } from "./sentAs.ts";
import type { Statuses } from "./statuses.ts";
import type { Mark } from "./store/marks.ts";
import type { Answers, Reaction, ReplyId } from "./store/replies.ts";
import { threadAt } from "./store/ties.ts";
import type { Tie, TieId } from "./store/ties.ts";

export type Outcome =
  | "sent"
  /** The service refused it, and would again. */
  | "failed"
  /** What was to be passed on is not to be had. */
  | "unread"
  /** It may be taken later. It is told again then, from its beginning. */
  | "waiting";

/** A reply that grows until it is whole. */
export interface Writing {
  readonly add: (text: string) => Effect.Effect<unknown>;
  readonly end: Effect.Effect<Outcome>;
  /** It is not so. What is there of it by now is known, and is to be taken back. */
  readonly drop: Effect.Effect<unknown>;
}

/** What goes where. */
interface Reply {
  readonly id: ReplyId;
  readonly tie: Tie;
  readonly place: string;
  readonly answers: Answers | undefined;
}

type Options = Pick<ChatMarkdown.Options<never>, "overflow" | "onPart" | "replyTo">;
type Sending = (
  thread: ChatThread,
  options: Options,
) => Effect.Effect<ChatMarkdown.Result, ChatMarkdown.ChatMarkdownError, Chat | Registry>;

const DENIED = { retry: "denied" } as const;
/** What was to be passed on cannot be read where it stands. */
class Unread extends Schema.TaggedError<Unread>()("Unread", { mayCome: Schema.Boolean }) {}
const isUnread = Schema.is(Unread);
/**
 * For so long it is tried again: a service may be away for a moment, and after a start of the server its connections come
 * one after the other. After that it is not to be had, or all that is said in the other place would wait for it.
 */
const PATIENCE = Schedule.max([Schedule.spaced("1 second"), Schedule.during("10 seconds")]);
const fromSource = <A, E, R>(read: Effect.Effect<A, E | Unread, R>) =>
  Effect.retry(read, { while: (error) => isUnread(error) && error.mayCome, schedule: PATIENCE });
/** Within one connection, the place that it goes to is away with it, and so that is what is waited for. */
const readFrom = <A, R>(source: ChatConnection, to: ChatConnection, read: Effect.Effect<A, ChatError, R>) =>
  source.id === to.id
    ? read
    : Effect.catchTag(read, "ChatError", ({ retry }) => new Unread({ mayCome: retry !== "denied" }));

/** Whether the service may take it later. */
const isForLater = (error: ChatError | ChatMarkdown.ChatMarkdownError): boolean => {
  const { retry } = error._tag === "ChatError" ? error : error.cause._tag === "Chat" ? error.cause.error : DENIED;
  return retry !== "denied";
};

/** Puts something on a message, or takes it back. That it cannot be done is for the agent alone. */
const react = ({ id, place }: Reply, { connection }: Line, mark: Mark, reaction: Reaction): Effect.Effect<Outcome> =>
  Effect.gen(function* () {
    const reacting = yield* connection.reacting ?? Effect.undefined;
    if (reacting === undefined) {
      return "failed" as const;
    }
    yield* reacting.set(threadAt(place), mark.messageId, reaction);
    return "sent" as const;
  }).pipe(
    Effect.tapError((error) =>
      Effect.logWarning("A reaction did not get to its chat", { table: "replies", row: id, error }),
    ),
    Effect.catchTag("ChatError", (error) => Effect.succeed<Outcome>(isForLater(error) ? "waiting" : "failed")),
  );

/** Writes replies to places, and remembers of each place whether it has refused one. */
export const makeWriting = Effect.fn("makeWriting")(function* (
  statuses: Statuses,
  lineOf: (tie: Tie) => Effect.Effect<Line | undefined>,
) {
  const store = yield* ChatStore;
  const callingIn = yield* makeCalling();
  const failed = new Set<TieId>();

  /**
   * Whether it is to be seen which message is answered: the agent has said so, or somebody else has written in the group
   * since, and nobody would know who is meant.
   */
  const isToBeSeen = Effect.fnUntraced(
    function* ({ adapter, aloneWith }: ChatConnection, thread: ChatThread, { isSure, mark }: Answers) {
      if (isSure || !adapter.descriptor.capabilities.has("history") || (yield* aloneWith(thread)) !== null) {
        return isSure;
      }
      const others = adapter.history(thread, { direction: "forward", from: mark.messageId }).pipe(
        Stream.filter(({ id, author }) => id !== mark.messageId && !author.isSelf && author.id !== mark.authorId),
        Stream.runHead,
      );
      return Option.isSome(yield* others);
    },
    // Then it goes without.
    Effect.orElseSucceed(() => false),
  );

  /** Where it goes, and to which message there. */
  const placeOf = Effect.fnUntraced(function* ({ id, tie, place, answers }: Reply, connection: ChatConnection) {
    const { adapter } = connection;
    const { capabilities } = adapter.descriptor;
    const here = threadAt(place);
    // A service without replies has threads below messages, and only what the agent has said goes into another one.
    const hasReplies = capabilities.has("replyTo");
    if (answers === undefined || (!hasReplies && !answers.isSure) || !(yield* isToBeSeen(connection, here, answers))) {
      return { thread: here, options: {} };
    }
    const { messageId } = answers.mark;
    const isThread = tie.place !== tie.channel || place !== tie.place;
    const thread =
      hasReplies || isThread || !capabilities.has("startThread")
        ? here
        : yield* Effect.orElseSucceed(adapter.startThread(here, messageId), () => here);
    yield* ask(store.replies.isAnswerIn(id, ChatThreads.toString(thread)));
    return { thread, options: hasReplies ? { replyTo: { messageId } } : {} };
  });

  const sending = Effect.fnUntraced(function* (reply: Reply, line: Line, users: ReadonlyArray<string>, send: Sending) {
    const { id, tie, answers } = reply;
    const { connection, services } = line;
    yield* ask(store.ties.writing(tie.id));
    const { thread, options } = yield* placeOf(reply, connection);
    const quoting =
      answers === undefined || answers.quote === null || connection.quoting === undefined
        ? identity
        : connection.quoting(answers.quote);
    const posted: Array<string> = [];
    return yield* send(thread, {
      ...options,
      overflow: connection.adapter.descriptor.capabilities.has("files") ? { file: { name: "answer.md" } } : "fail",
      // Somebody may answer below it while it still grows.
      onPart: ({ messageId }) => {
        posted.push(messageId);
        return Effect.andThen(
          ask(store.replies.posted(id, posted)),
          tie.isFirst ? openBelow(store, connection, thread, messageId, tie.threadId) : Effect.void,
        );
      },
    }).pipe(
      quoting,
      users.length === 0 ? identity : connection.notifying(users),
      Effect.tapError(({ cause }) =>
        Effect.logWarning("A reply did not get to its chat", { table: "replies", row: id, error: cause }),
      ),
      Effect.matchEffect({
        onSuccess: Effect.fnUntraced(function* ({ parts }) {
          const ids = parts.map(({ messageId }) => messageId);
          yield* ask(store.written.add(tie.connectionId, ChatThreads.toString(thread), ids));
          return "sent" as const;
        }),
        onFailure: (error) => isNotTaken(tie, isForLater(error)),
      }),
      Effect.provideContext(services),
    );
  });

  const isNotTaken = ({ id }: Tie, isLater: boolean) =>
    Effect.sync((): Outcome => {
      if (!isLater) {
        failed.add(id);
      }
      return isLater ? "waiting" : "failed";
    });

  /**
   * Passes on one message, which stands as that of who wrote it. Only the place that it goes to can have it wait, as all
   * that is said there later waits with it.
   */
  const passOn = Effect.fnUntraced(function* (
    mark: Mark,
    { place }: Pick<Reply, "place">,
    { connection, services }: Line,
    isThere: (ids: ReadonlyArray<string>) => Effect.Effect<void>,
  ) {
    const there = threadAt(place);
    const { from, source, message } = yield* fromSource(
      Effect.gen(function* () {
        const tie = yield* ask(store.ties.get(mark.tieId));
        const its = tie === undefined ? undefined : (yield* lineOf(tie))?.connection;
        if (tie === undefined || its === undefined) {
          return yield* new Unread({ mayCome: tie !== undefined });
        }
        if (its.zoneId !== connection.zoneId) {
          return yield* new Unread({ mayCome: false });
        }
        return {
          from: tie,
          source: its,
          message: yield* readFrom(its, connection, messageOf(its, tie, mark.messageId)),
        };
      }),
    );
    const ids =
      source.id !== connection.id || connection.forward === undefined
        ? []
        : yield* Effect.catchTag(connection.forward(message, there), "ChatError", (error) =>
            error.retry === "denied" ? Effect.succeed([]) : Effect.fail(error),
          );
    if (ids.length > 0) {
      return yield* isThere(ids);
    }
    const { markdown, files, unattachedNote } = yield* fromSource(
      readFrom(source, connection, quotationOf(source, from, message, connection.adapter)),
    );
    yield* ChatMarkdown.post(there, markdown, {
      files,
      unattachedNote,
      onPart: ({ messageId }) => isThere([messageId]),
    }).pipe(Effect.provideContext(services));
  });

  /** Passes on what others wrote, one after the other. */
  const forward = Effect.fnUntraced(function* (
    reply: Reply,
    line: Line,
    marks: ReadonlyArray<Mark>,
  ): Effect.fn.Return<Outcome> {
    const { id, tie, place } = reply;
    yield* place === tie.place && !tie.isFirst ? statuses.answers(tie) : Effect.void;
    yield* ask(store.ties.writing(tie.id));
    const posted: Array<string> = [];
    const isThere = (ids: ReadonlyArray<string>) => {
      posted.push(...ids);
      return Effect.andThen(
        ask(store.replies.posted(id, posted)),
        Effect.forEach(
          tie.isFirst ? ids : [],
          (one) => openBelow(store, line.connection, threadAt(place), one, tie.threadId),
          { discard: true },
        ),
      );
    };
    if (marks.length === 0) {
      return "unread";
    }
    for (const mark of marks) {
      const outcome = yield* passOn(mark, reply, line, isThere).pipe(
        Effect.as<Outcome>("sent"),
        Effect.tapError((error) =>
          Effect.logWarning("A message was not forwarded", { table: "replies", row: id, error }),
        ),
        Effect.catchTag(["ChatError", "ChatMarkdownError", "Unread"], (error) =>
          error._tag === "Unread" ? Effect.succeed<Outcome>("unread") : isNotTaken(tie, isForLater(error)),
        ),
      );
      if (outcome === "waiting") {
        return outcome;
      }
      if (outcome !== "sent") {
        // Those before it stay there.
        yield* ask(store.written.add(tie.connectionId, place, posted));
        return outcome;
      }
    }
    yield* ask(store.written.add(tie.connectionId, place, posted));
    return "sent";
  });

  /** Sends one that is whole, with no other links than those of people whom it may call. */
  const post = Effect.fnUntraced(function* (reply: Reply, line: Line, text: string): Effect.fn.Return<Outcome> {
    const calling = yield* callingIn(line.connection, reply, text);
    return yield* sending(reply, line, calling.users, (thread, options) =>
      ChatMarkdown.post(thread, calling.text, options),
    );
  });

  /** Who asked, as a service may show a text to somebody while it is written. */
  const recipientOf = Effect.fnUntraced(function* ({ reached }: Tie, { connection, recipient }: Line) {
    const from = reached === null ? undefined : sentFrom(reached);
    if (from === undefined || connection.adapter.nativeStream === undefined) {
      return recipient;
    }
    return (yield* ask(store.messages.askerOf(from.message)))?.who.id ?? recipient;
  });

  /**
   * In a message that is there from its first words on. It grows by being edited, and services tell nobody of a mention
   * that comes with an edit: with one, it waits until it is whole. What is there of it is taken back then.
   */
  const inMessage = Effect.fnUntraced(function* (reply: Reply, line: Line, given: ReadonlyArray<string>) {
    const { tie, place } = reply;
    yield* place === tie.place && !tie.isFirst ? statuses.answers(tie) : Effect.void;
    const recipient = yield* recipientOf(tie, line);
    const deltas = yield* Queue.unbounded<string, Cause.Done>();
    const writing = yield* Effect.forkChild(
      sending(reply, line, [], (thread, options) =>
        ChatMarkdown.stream(thread, Stream.fromQueue(deltas), {
          ...options,
          ...(recipient === undefined ? {} : { recipient }),
        }),
      ),
    );
    let isHeld = false;
    const add = Effect.fnUntraced(function* (more: string) {
      if (!isHeld) {
        const { text, users } = yield* callingIn(line.connection, reply, withOnly(more, given));
        isHeld = users.length > 0;
        yield* isHeld ? Effect.void : Queue.offer(deltas, text);
      }
    });
    const drop = Effect.andThen(Queue.end(deltas), Fiber.join(writing));
    const end = Effect.suspend(() =>
      isHeld ? Effect.as(Fiber.interrupt(writing), "waiting" as const satisfies Outcome) : drop,
    );
    return { add, end, drop } satisfies Writing;
  });

  /** In what the service shows of the agent at work. As a message it is sent once, when it is whole. */
  const inStatus = (reply: Reply, line: Line, given: ReadonlyArray<string>): Writing => {
    const { tie } = reply;
    let text = "";
    return {
      add: (more) => {
        text += more;
        return statuses.writes(tie, withPlainMentions(text));
      },
      end: Effect.suspend(() => Effect.andThen(statuses.answers(tie), post(reply, line, withOnly(text, given)))),
      drop: statuses.drops(tie),
    };
  };

  return {
    post,
    forward,
    react,
    /** `given` are the links that it may have. */
    write: Effect.fnUntraced(function* (reply: Reply, line: Line, given: ReadonlyArray<string>) {
      return !reply.tie.isFirst && reply.place === reply.tie.place && (yield* statuses.hasAnswer(reply.tie))
        ? inStatus(reply, line, given)
        : yield* inMessage(reply, line, given);
    }),
    /** Whether a place has refused one for good since this was asked last. */
    hasFailedIn: (tie: TieId): boolean => failed.delete(tie),
  };
});

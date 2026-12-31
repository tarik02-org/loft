import type { ChatAdapter, Posted } from "effect/chat/ChatAdapter";
import { ChatError, NotFound } from "effect/chat/ChatError";
import type { ChatThread } from "effect/chat/ChatThread";
import type { Action } from "effect/chat/ChatUi";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { PLUGIN } from "../Bot.ts";
import { filed, sendFiles } from "./filing.ts";
import type { Messages } from "./MessageStore.ts";
import { Quote } from "./quoting.ts";
import { chainAt, chatAt, isFromBefore, isOfOne, placeOf, sentTo } from "./places.ts";
import type { AskTelegram, Telegram } from "./telegram.ts";

const notFound = (op: string, detail: string) =>
  new ChatError({ platform: PLUGIN, op, reason: new NotFound({ detail }) });
/** The message that is answered was deleted. */
const isTargetGone = ({ reason }: ChatError) =>
  reason._tag === "NotFound" && reason.detail === "reply_target_not_found";

/** Telegram refuses the whole message if a button of it leads to a name that only this machine knows, as `localhost`. */
const isPublic = (url: string) => URL.canParse(url) && /[.:]/.test(new URL(url).hostname);
const pressable = (actions: ReadonlyArray<Action>) =>
  actions.filter((action) => action._tag !== "LinkButton" || isPublic(action.url));

interface AdapterOptions {
  /** What the adapter of the library can do, which it says without a token. */
  readonly shape: Telegram["adapter"]["descriptor"];
  readonly telegram: AskTelegram;
  readonly accountId: string;
  readonly messages: Messages;
  /** Whether what is said there may be kept. */
  readonly isKept: (thread: ChatThread) => Effect.Effect<boolean>;
}

/**
 * The adapter of the library, with what Telegram has not and Loft adds from what it has kept: chains of replies as
 * threads, and what was said before.
 */
export const makeAdapter = ({ shape, telegram, accountId, messages, isKept }: AdapterOptions): ChatAdapter => {
  const using = <A>(act: (adapter: ChatAdapter) => Effect.Effect<A, ChatError>) =>
    Effect.flatMap(telegram, ({ adapter }) => act(adapter));

  const post: ChatAdapter["post"] = Effect.fnUntraced(function* (thread, { replyTo, actions = [], ...content }) {
    const rootId = placeOf(thread)?.rootId;
    const answered =
      rootId === undefined
        ? replyTo
        : (replyTo ?? { messageId: (yield* messages.lastOfOthers(thread, accountId)) ?? rootId });
    /** Telegram has nothing any more that could be answered. */
    const target = answered !== undefined && isFromBefore(answered.messageId) ? undefined : answered;
    const asPeople = actions.length === 0 ? filed(content.files ?? [], content.markdown) : undefined;
    const send = (to: typeof replyTo) =>
      asPeople !== undefined
        ? Effect.flatMap(telegram, ({ api }) => sendFiles(api, thread, asPeople, to))
        : using((adapter) =>
            adapter.post(sentTo(thread), {
              ...content,
              actions: pressable(actions),
              ...(to === undefined ? {} : { replyTo: to }),
            }),
          );
    const quote = yield* Quote;
    const { id, timestamp } = yield* send(target).pipe(
      // Telegram refuses all of it if the words are not in the message as they stand, also for a word in bold.
      Effect.catchIf(
        (error) => quote !== undefined && error.reason._tag === "InvalidRequest",
        () => Effect.provideService(send(target), Quote, undefined),
      ),
      Effect.catchIf(isTargetGone, () => send(undefined)),
    );
    // Without it nobody would know what a reply to it is about.
    yield* messages.keep({
      id,
      thread,
      timestamp,
      author: { id: accountId, isBot: true, isSelf: true },
      text: (yield* isKept(thread)) ? content.markdown : "",
      mentions: [],
      attachments: [],
      raw: null,
    });
    return { id, thread, timestamp } satisfies Posted;
  });

  return {
    descriptor: {
      ...shape,
      capabilities: new Set([...shape.capabilities, "history", "fetchMessage", "startThread"]),
    },
    post,
    edit: Effect.fnUntraced(function* (thread, id, { actions = [], markdown }) {
      yield* using((adapter) => adapter.edit(sentTo(thread), id, { markdown, actions: pressable(actions) }));
      yield* (yield* isKept(thread)) ? messages.reword(thread, id, markdown) : Effect.void;
    }),
    delete: (thread, id) =>
      Effect.andThen(
        using((adapter) => adapter.delete(sentTo(thread), id)),
        messages.forget(thread, id),
      ),
    fetchMessage: Effect.fnUntraced(function* (thread, id) {
      return (yield* messages.find(thread, id)) ?? (yield* notFound("fetchMessage", "not_kept"));
    }),
    history: (thread, { direction, from }) => messages.history(thread, direction, from),
    startThread: (thread, id) => {
      const place = placeOf(thread);
      if (place === undefined) {
        return notFound("startThread", "no_such_place");
      }
      // A topic and a chain are threads themselves.
      if (place.topicId !== undefined || place.rootId !== undefined) {
        return Effect.succeed(thread);
      }
      const chain = chainAt(place.chatId, id);
      // With one person nothing else tells an answer to this message from all that they write.
      return isOfOne(place) ? Effect.as(messages.beginsChain(thread, id, chain), chain) : Effect.succeed(chain);
    },
    getThread: (thread) => {
      const place = placeOf(thread);
      return place === undefined || (place.topicId === undefined && place.rootId === undefined)
        ? using((adapter) => adapter.getThread(thread))
        : Effect.succeed({ thread, kind: "thread", parent: chatAt(place.chatId), raw: null });
    },
    download: (thread, attachment, options) =>
      Stream.unwrap(Effect.map(telegram, ({ adapter }) => adapter.download(sentTo(thread), attachment, options))),
    opener: (thread) => using((adapter) => adapter.opener(sentTo(thread))),
    getUser: (id, options) => using((adapter) => adapter.getUser(id, options)),
    followUp: (deferred, content) => using((adapter) => adapter.followUp(deferred, content)),
  };
};

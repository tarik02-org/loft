import { ask } from "@loft/database/Store";
import type { ThreadId } from "@loft/domain/Thread";
import { Rejected } from "@loft/domain/error";
import type { NotFound } from "@loft/domain/error";
import { isOffText } from "@loft/domain/TurnedOff";
import type { ChatError } from "effect/chat/ChatError";
import type { ChatMessage } from "effect/chat/ChatMessage";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import type { ChatConnection } from "../contract/Connections.ts";
import { ChatStore } from "./ChatStore.ts";
import { makeIsOff } from "./off.ts";
import { sentFrom } from "./sentAs.ts";
import type { StoredOwner } from "./store/owners.ts";
import { hasUnread, threadAt } from "./store/ties.ts";
import type { Tie } from "./store/ties.ts";
import { targetOf } from "./targets.ts";
import type { TurnNow } from "./telling.ts";
import { makeTurnNow } from "./turnNow.ts";

/** Of a channel, for the one that an agent speaks of. */
const MOST_LOOKED_AT = 200;

/** As an agent quotes it: lines and spaces may differ. */
const plain = (text: string): string => text.replaceAll(/\s+/g, " ").trim().toLowerCase();

export const refused = (detail: string) => new Rejected({ reason: { _tag: "Invalid" }, detail });

interface Handing {
  readonly tie: Tie;
  readonly connection: ChatConnection;
  readonly owner: StoredOwner;
  /** The turn of the agent that hands it on. */
  readonly turn: TurnNow;
}
/** A place as a whole, with what Loft calls the last message from there. */
export type HandedPlace = Handing & { readonly _tag: "Place"; readonly last: string };
/** What one message is about, in a channel or in the chat with the owner alone. That stays. */
export type HandedMessage = Handing & {
  readonly _tag: "Message";
  readonly message: ChatMessage;
  /** Whether it is the owner's own, from the chat with them. */
  readonly isDirect: boolean;
};
export type Handed = HandedPlace | HandedMessage;

/** Finds what an agent wants to hand on, if it may be: a place, or what one message of a channel is about. */
export const makeHandable = Effect.fn("makeHandable")(function* (
  connections: Effect.Effect<ReadonlyArray<ChatConnection>>,
) {
  const store = yield* ChatStore;
  const isOff = yield* makeIsOff();

  const turnOf = yield* makeTurnNow();

  /** The one message of a channel that has these words, if it has no thread of Loft yet. */
  const messageWith = Effect.fnUntraced(function* (connection: ChatConnection, tie: Tie, words: string) {
    const { adapter, readable } = connection;
    if (!adapter.descriptor.capabilities.has("startThread")) {
      return yield* refused(`${connection.serviceName} has no threads below messages.`);
    }
    const wanted = plain(words);
    const found = yield* adapter.history(threadAt(tie.place), { direction: "backward" }).pipe(
      Stream.take(MOST_LOOKED_AT),
      Stream.filter(({ author }) => !author.isSelf && !author.isBot),
      Stream.filterEffect((message) => Effect.map(readable(message), (text) => plain(text).includes(wanted))),
      Stream.runHead,
    );
    return Option.isNone(found) || wanted === ""
      ? yield* refused(`No message in "${tie.name}" has these words. Give them exactly as they stand there.`)
      : found.value;
  });

  /** What the owner has written in their own chat: with this number, or last. */
  const ofOwner = Effect.fnUntraced(function* (from: Handing, number: string | undefined) {
    const { tie, connection, owner, turn } = from;
    const heard = [turn.lastSentAs, tie.reached].flatMap((one) => (one === null ? [] : [sentFrom(one)]));
    const last = heard.find((one) => one?.tie === tie.id);
    const mark = yield* number === undefined
      ? last === undefined
        ? Effect.undefined
        : ask(store.marks.heardAs(tie.id, last.message))
      : ask(store.marks.named(number.trim()));
    if (mark?.tieId !== tie.id || mark.authorId !== owner.userId) {
      return yield* refused(
        `That is no message of the person in "${tie.name}". Say with \`message\` which one, by the number that it has there.`,
      );
    }
    const message = yield* connection.adapter.fetchMessage(threadAt(tie.place), mark.messageId);
    return { ...from, _tag: "Message", message, isDirect: true } satisfies HandedMessage;
  });

  return Effect.fnUntraced(function* (
    threadId: ThreadId,
    name: string,
    words?: string,
  ): Effect.fn.Return<Handed, Rejected | NotFound | ChatError> {
    const turn = yield* turnOf(threadId);
    const target = targetOf(
      {
        to: name,
        isInChannel: false,
        on: undefined,
        quote: undefined,
        forwards: undefined,
        reaction: undefined,
        text: "",
      },
      turn,
      // To write to the person is always right, and to have their chat go elsewhere is not.
      (yield* ask(store.ties.ofThread(threadId))).map((one) =>
        Object.assign({}, one, { isOwners: false, isOnAsk: false }),
      ),
    );
    if (target._tag !== "Place") {
      return yield* refused(target._tag === "Refused" ? target.why : `"${name}" is no place.`);
    }
    const { tie } = target;
    if (tie.isFirst) {
      return yield* refused(`Nobody has written to you in "${tie.name}": it is where you may write first.`);
    }
    const connection = (yield* connections).find(({ id }) => id === tie.connectionId);
    const owner = yield* ask(store.owners.of(tie.connectionId));
    if (yield* isOff(tie.connectionId)) {
      return yield* refused(isOffText(`The chat of "${tie.name}"`));
    }
    if (connection === undefined || owner === undefined) {
      return yield* refused(`The service of "${tie.name}" is not connected now.`);
    }
    const { capabilities } = connection.adapter.descriptor;
    if (!capabilities.has("history") || !capabilities.has("fetchMessage")) {
      return yield* refused(
        `${connection.serviceName} does not say what was written there, so it cannot be handed on.`,
      );
    }
    const from = { tie, connection, owner, turn };
    if (tie.place === owner.direct) {
      return yield* ofOwner(from, words);
    }
    if (words !== undefined) {
      if (tie.place !== tie.channel) {
        return yield* refused(`"${tie.name}" is a conversation, which goes on as a whole. Leave \`message\` out.`);
      }
      return { ...from, _tag: "Message", message: yield* messageWith(connection, tie, words), isDirect: false };
    }
    // The thread has it first. The chat notes it only once it is done with what the agent said before.
    const isInTurn = turn.lastSentAs !== null && sentFrom(turn.lastSentAs)?.tie === tie.id;
    const reached = isInTurn ? turn.lastSentAs : tie.reached;
    if (hasUnread(tie, reached)) {
      return yield* refused(
        `Another message from "${tie.name}" has come, and gets to you first. Hand it on after that.`,
      );
    }
    const last = reached === null ? undefined : sentFrom(reached);
    if (last === undefined) {
      return yield* refused(
        `Nobody has written to you in "${tie.name}". If a message there is a matter of its own, say with \`message\` which.`,
      );
    }
    // It may say that it is to be handed on, and would go from thread to thread without end.
    if (yield* ask(store.moves.hasMoved(last.message))) {
      return yield* refused(`"${tie.name}" was handed on with its last message already. Go on with it yourself.`);
    }
    return { ...from, _tag: "Place", last: last.message };
  });
});

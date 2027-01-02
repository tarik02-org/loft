import { ask } from "@loft/database/Store";
import { Person } from "@loft/plugin/server/Person";
import * as Chat from "effect/chat/Chat";
import * as ChatEvent from "effect/chat/ChatEvent";
import { NotAccepted } from "effect/chat/ChatHandler";
import { mentionsSelf, repliesToSelf } from "effect/chat/ChatMessage";
import * as ChatThread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";

import { ChatStore } from "./ChatStore.ts";
import type { ChatConnection } from "../contract/Connections.ts";
import type { Deciding } from "./deciding.ts";
import type { Linking } from "./linking.ts";
import { makeReactions } from "./reactions.ts";
import { makeWaited } from "./waited.ts";

const LINKED = "This account is linked with Loft now. Write to me here, or mention me where I am.";
const WRONG = "This is not the code that Loft shows.";

interface HearingOptions {
  readonly linking: Linking;
  readonly deciding: Pick<Deciding, "decide" | "remember">;
  /** Says that an account was linked. */
  readonly linked: Effect.Effect<void>;
  /** Has what was kept given to threads. */
  readonly stir: Effect.Effect<void>;
  /** Says that a bundle may have begun. */
  readonly bundled: Effect.Effect<void>;
}

/** Decides which messages are for Loft at all, and keeps those. What becomes of them is in `taking.ts`. */
export const makeHearing = Effect.fn("makeHearing")(function* ({
  linking,
  linked,
  deciding: { decide, remember },
  stir,
  bundled,
}: HearingOptions) {
  const store = yield* ChatStore;
  const person = yield* Person;
  const { isApart } = yield* makeWaited();
  const reacted = yield* makeReactions();

  const created = Effect.fnUntraced(function* (connection: ChatConnection, event: ChatEvent.MessageCreated) {
    const { author, thread } = event.message;
    if (author.isSelf) {
      return;
    }
    // An app may write in somebody's name, also in the owner's: then it is a bot all the same, and none that is known.
    const isBot = author.isBot && (yield* connection.who(author.id)).known.isBot === true;
    if (author.isBot && !isBot) {
      return;
    }
    // In a channel there are others, whatever the service calls it.
    if (!isBot && event.kind !== "channel" && (yield* connection.aloneWith(thread)) === author.id) {
      const tried = yield* linking.tryCode(connection, event);
      if (tried !== "none") {
        yield* tried === "linked" ? linked : Effect.void;
        const { post } = yield* Chat.Chat;
        // It is linked all the same, and the app shows it.
        return yield* post(thread, { markdown: tried === "linked" ? LINKED : WRONG }).pipe(
          Effect.tap(({ id }) => ask(store.written.add(connection.id, ChatThread.toString(thread), [id]))),
          Effect.ignore,
        );
      }
    }
    const owner = yield* ask(store.owners.of(connection.id));
    // Without them nobody could be asked for leave, so nobody is answered.
    if (owner === undefined || (isBot && owner.userId === author.id)) {
      return;
    }
    const place = ChatThread.toString(thread);
    const decided = yield* decide(connection, event, owner);
    const { isOwner, isDirect, channel, settled } = decided;
    if (connection.groups !== undefined && !isDirect && settled.listensTo.from._tag !== "Place") {
      return;
    }
    if (isOwner && isDirect && event.kind === "direct" && owner.direct !== place) {
      yield* ask(store.owners.setDirect(connection.id, author.id, place));
    }
    const isMention = mentionsSelf(event.message);
    const isAddressed = isDirect || isMention || repliesToSelf(event.message);
    const hears = settled.hears.value;
    const isAsked = hears === "everything" || (hears !== "nothing" && isAddressed);
    // In a channel itself the rule holds, whatever thread it goes to: all who are there write in it.
    const goesOn = !isAsked && event.kind !== "channel" && (yield* isApart(connection, place));
    const isOfAll =
      event.kind === "channel" ? !isMention : !isAsked && !goesOn && connection.groups?.isChain(thread) === true;
    // What it says is read once the bundle is due, and is kept nowhere until then.
    if (typeof hears === "object" && isOfAll) {
      yield* ask(store.bundles.add(connection.id, ChatThread.toString(channel), event.message, hears.minutes));
      return yield* bundled;
    }
    // Bots that nobody has let in write all the time. The owner finds them where the rules are.
    if (isBot && settled.may.value === "nothing") {
      return yield* isAddressed ? remember(connection, decided) : Effect.void;
    }
    // Of somebody who may have nothing done, the owner hears if they spoke to the bot itself.
    if (settled.may.value === "nothing" ? isAddressed : isAsked || goesOn) {
      yield* ask(store.messages.keep(connection.id, ChatEvent.dedupeKey(event), event));
      yield* stir;
    }
  });

  const stopRequested = Effect.fnUntraced(function* (
    { id }: ChatConnection,
    { userId, thread }: ChatEvent.StopRequested,
  ) {
    const owner = yield* ask(store.owners.of(id));
    const tie = yield* ask(store.ties.at(id, ChatThread.toString(thread)));
    if (owner?.userId === userId && tie !== undefined) {
      yield* Effect.ignore(person.stop(tie.threadId, { key: tie.id, name: tie.called }));
    }
  });

  return {
    created,
    /** Fails if it could not be kept, so that the service sends it again. */
    heard: (connection: ChatConnection, event: ChatEvent.ChatEvent) =>
      Effect.gen(function* () {
        switch (event._tag) {
          case "MessageCreated":
            return yield* created(connection, event);
          case "StopRequested":
            return yield* stopRequested(connection, event);
          case "ReactionAdded":
          case "ReactionRemoved":
            return yield* reacted(connection, event);
        }
      }).pipe(
        Effect.tapCause((cause) => Effect.logWarning("A message from a chat was not kept", { error: cause })),
        // BOUNDARY: Any failure to store an incoming message, including a defect, must withhold acknowledgement for redelivery.
        Effect.catchCause(() => Effect.fail(new NotAccepted({}))),
      ),
  };
});

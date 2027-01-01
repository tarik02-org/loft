import { ask } from "@loft/database/Store";
import { calledOf } from "@loft/domain/Who";
import type { MessageCreated } from "effect/chat/ChatEvent";
import type { ChatThread } from "effect/chat/ChatThread";
import * as Thread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";

import type { ChatPerson } from "../contract/Chat.ts";
import type { ChatConnection } from "../contract/Connections.ts";
import { settle } from "../rules.ts";
import type { Settled } from "../rules.ts";
import { ChatStore } from "./ChatStore.ts";
import type { StoredOwner } from "./store/owners.ts";
import type { Tie } from "./store/ties.ts";

/** The owner only by the ID of the account, as the service says it. They need no other name than the person has. */
export type Sender =
  | { readonly isOwner: true; readonly somebody: undefined }
  | { readonly isOwner: false; readonly somebody: ChatPerson };

/** Who wrote a message, where, and what holds for that. */
export type Decided = Sender & {
  /** Whether they alone see the place beside the bot. */
  readonly isDirect: boolean;
  /** The channel, also for a thread in it: rules are about that. */
  readonly channel: ChatThread;
  /** What people call the place, and the short name that an agent has for it if no other place has that. */
  readonly called: { readonly name: string; readonly wanted: string };
  readonly settled: Settled;
};

/** Finds out what holds for a message, by the word of the service and the rules of the person. */
export const makeDeciding = Effect.fn("makeDeciding")(function* () {
  const store = yield* ChatStore;
  /** What thread is below which channel never changes. */
  const channels = new Map<string, ChatThread>();

  const nameOf = Effect.fnUntraced(function* ({ adapter }: ChatConnection, channel: ChatThread) {
    if (!adapter.descriptor.capabilities.has("getThread")) {
      return undefined;
    }
    // A message is answered also where nobody says what the place is called.
    const { name } = yield* Effect.orElseSucceed(adapter.getThread(channel), () => ({ name: undefined }));
    return name;
  });
  const calledIn = Effect.fnUntraced(function* (
    connection: ChatConnection,
    channel: ChatThread,
    { isDirect, somebody }: Pick<Decided, "isDirect" | "somebody">,
  ) {
    const { serviceName } = connection;
    if (isDirect) {
      const name = somebody === undefined ? undefined : calledOf(somebody.known);
      return name === undefined
        ? { name: serviceName, wanted: "direct" }
        : { name: `${name} in ${serviceName}`, wanted: name };
    }
    const name = yield* nameOf(connection, channel);
    return name === undefined ? { name: serviceName, wanted: serviceName } : { name: `#${name}`, wanted: name };
  });

  const channelOf = Effect.fnUntraced(function* (
    { id, adapter }: ChatConnection,
    { kind, thread }: Pick<MessageCreated, "kind" | "thread">,
  ) {
    if (kind !== "thread" || !adapter.descriptor.capabilities.has("getThread")) {
      return thread;
    }
    const key = `${id} ${Thread.toString(thread)}`;
    const known = channels.get(key);
    if (known !== undefined) {
      return known;
    }
    const { parent = thread } = yield* adapter.getThread(thread);
    channels.set(key, parent);
    return parent;
  });

  /** So that a person can choose them for a rule. It is no use of a message that this did not work for. */
  const remember = (connection: ChatConnection, { somebody, isDirect, channel }: Decided) =>
    Effect.gen(function* () {
      if (somebody !== undefined) {
        const { id } = somebody.known;
        yield* ask(
          store.rules.know(connection.id, {
            about: { _tag: "Person", userId: id },
            name: calledOf(somebody.known),
            kind: somebody.kind,
          }),
        );
      }
      const { capabilities } = connection.adapter.descriptor;
      if (!isDirect && capabilities.has("getThread")) {
        const { name } = yield* connection.adapter.getThread(channel);
        const place = Thread.toString(channel);
        yield* ask(
          store.rules.know(connection.id, { about: { _tag: "Place", place }, name: name ?? place, kind: null }),
        );
      }
    }).pipe(
      // BOUNDARY: Even a store defect while populating rule suggestions must not prevent processing the incoming message.
      Effect.catchCause((cause) =>
        Effect.logWarning("Who wrote to a chat is not among those that rules can be about", { error: cause }),
      ),
    );

  const decide = Effect.fnUntraced(function* (connection: ChatConnection, event: MessageCreated, owner: StoredOwner) {
    const { author, thread } = event.message;
    const sender: Sender =
      owner.userId === author.id
        ? { isOwner: true, somebody: undefined }
        : { isOwner: false, somebody: yield* connection.who(author.id) };
    const { isOwner, somebody } = sender;
    // In a channel there are others, whatever the service calls it.
    const isDirect = event.kind !== "channel" && (yield* connection.aloneWith(thread)) === author.id;
    const channel = yield* channelOf(connection, event);
    const settled = settle(yield* ask(store.rules.of(connection.id)), {
      person: { userId: author.id, kind: somebody?.kind ?? "member", isOwner },
      place: { id: Thread.toString(channel), isDirect, isGroup: !isDirect && connection.groups !== undefined },
    });
    const called = yield* calledIn(connection, channel, { isDirect, somebody });
    return { ...sender, isDirect, channel, called, settled } satisfies Decided;
  });
  /** What holds for a channel, whoever writes there. */
  const channelRules = Effect.fnUntraced(function* (connection: ChatConnection, channel: ChatThread) {
    const settled = settle(yield* ask(store.rules.of(connection.id)), {
      person: { userId: "", kind: "member", isOwner: false },
      place: { id: Thread.toString(channel), isDirect: false, isGroup: connection.groups !== undefined },
    });
    return { settled, called: yield* calledIn(connection, channel, { isDirect: false, somebody: undefined }) };
  });
  return { decide, remember, channelRules };
});
export type Deciding = Effect.Success<ReturnType<typeof makeDeciding>>;

/** Where approvals for a place go by the rules for the owner there, if anywhere, and whether "Always" can be said so. */
export const placeOfAsking = Effect.fnUntraced(function* ({
  connectionId: id,
  place,
  channel,
}: Pick<Tie, "connectionId" | "place" | "channel">) {
  const store = yield* ChatStore;
  const owner = yield* ask(store.owners.of(id));
  if (owner === undefined) {
    return undefined;
  }
  const { approvals, always } = settle(yield* ask(store.rules.of(id)), {
    person: { userId: owner.userId, kind: "member", isOwner: true },
    place: { id: channel, isDirect: place === owner.direct },
  });
  if (approvals.value === "loft") {
    return undefined;
  }
  const asked = approvals.value === "there" ? place : owner.direct;
  return { place: asked, isDirect: asked === owner.direct, hasAlways: always.value === "alsoThere" };
});

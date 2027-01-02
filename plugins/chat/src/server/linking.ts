import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { calledOf } from "@loft/domain/Who";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { dedupeKey } from "effect/chat/ChatEvent";
import type { MessageCreated } from "effect/chat/ChatEvent";
import * as ChatThread from "effect/chat/ChatThread";

import type { ConnectionId, LinkCode } from "../contract/Chat.ts";
import { ChatStore } from "./ChatStore.ts";
import type { ChatConnection } from "../contract/Connections.ts";

/** Without those that look like another one. */
const SIGNS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const HALF = 4;
const LASTS = Duration.toMillis(Duration.minutes(10));
/** After so many that are wrong, none is right any more. */
const MOST_WRONG = 5;

/** What of a message may be a code, however it was typed; nothing for any other message. */
const codeIn = (text: string): string | undefined => {
  const [, first, second] = /^([a-z\d]{4})[\s-]?([a-z\d]{4})$/i.exec(text.trim()) ?? [];
  return first === undefined || second === undefined ? undefined : `${first}-${second}`.toUpperCase();
};

/**
 * Finds out which account is that of the person who uses Loft. Only they see the code, in the app, and only the bot sees
 * who writes it, by the word of the service.
 */
export const makeLinking = Effect.fn("makeLinking")(function* () {
  const store = yield* ChatStore;
  const random = yield* SecureRandom.SecureRandom;
  const atomically = yield* makeAtomically();

  return {
    begin: Effect.fn("Chat.link")(function* (id: ConnectionId) {
      // There are 32 of them, so each is as likely as the others.
      const signs = Array.from(yield* random.randomBytes(2 * HALF), (byte) => SIGNS[byte % SIGNS.length]).join("");
      const code = `${signs.slice(0, HALF)}-${signs.slice(HALF)}`;
      const expiresAt = (yield* Clock.currentTimeMillis) + LASTS;
      yield* ask(store.owners.setCode(id, code, expiresAt));
      return { code, expiresAt } satisfies Omit<LinkCode, "url">;
    }),
    /**
     * With the code, the account that wrote it is the owner's from now on. Only for a chat with one person alone. `none` is
     * a message like any other: it is no code, or nobody waits for one.
     */
    tryCode: Effect.fn("Chat.tryCode")(function* ({ id, who }: ChatConnection, event: MessageCreated) {
      const { author, text, thread } = event.message;
      const said = codeIn(text);
      if (said === undefined) {
        return "none";
      }
      const { known } = yield* who(author.id);
      return yield* Effect.gen(function* () {
        const code = yield* store.owners.lockCode(id);
        if (code === undefined || code.wrong >= MOST_WRONG) {
          return "none";
        }
        if (code.code !== said) {
          yield* store.owners.countWrong(id);
          return "wrong";
        }
        // It may come once more, and is nothing for an agent then.
        yield* store.messages.passOver(id, dedupeKey(event), event);
        yield* store.owners.set(id, { userId: author.id, name: calledOf(known) }, ChatThread.toString(thread));
        return "linked";
      }).pipe(atomically, orDieAway);
    }),
  };
});
export type Linking = Effect.Success<ReturnType<typeof makeLinking>>;

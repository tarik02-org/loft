import { ask } from "@loft/database/Store";
import { calledOf } from "@loft/domain/Who";
import * as Excerpt from "@loft/utils/Excerpt";
import type { MessageCreated } from "effect/chat/ChatEvent";
import { linkButton } from "effect/chat/ChatUi";
import * as ChatThread from "effect/chat/ChatThread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { ChatPerson } from "../contract/Chat.ts";
import type { ChatConnection } from "../contract/Connections.ts";
import { ChatStore } from "./ChatStore.ts";
import { noteLine } from "./ownLines.ts";
import type { StoredOwner } from "./store/owners.ts";
import { threadAt } from "./store/ties.ts";

/** Somebody may write again and again, and the owner knows by then. */
const TOLD_AGAIN_AFTER = 10 * 60_000;
/** Two bots could answer each other without end. So many messages of theirs go to agents in a row within that time. */
export const MOST_IN_ROW = 5;
export const IN_ROW_WITHIN = 60 * 60_000;
/** Of what they wrote, for the agent. */
const LONGEST = 2000;

/**
 * Tells the owner of those who wrote to the bot and may have nothing done, whom nobody answers. The agent of their chat
 * knows of them with their next message: `AWAY`.
 */
export const makeTurnedAway = Effect.fn("makeTurnedAway")(function* () {
  const store = yield* ChatStore;

  return Effect.fnUntraced(function* (
    connection: ChatConnection,
    { direct }: StoredOwner,
    { known }: ChatPerson,
    { message, kind }: MessageCreated,
    called: string,
    /** Whether it is only for now, as nobody but bots has written there. */
    isInRow = false,
  ) {
    const { id, adapter, linkTo, readable } = connection;
    const now = yield* Clock.currentTimeMillis;
    if (yield* ask(store.lines.isTold(id, message.author.id, now - (isInRow ? IN_ROW_WITHIN : TOLD_AGAIN_AFTER)))) {
      return;
    }
    const text = yield* readable(message);
    const url = linkTo(message.thread, message.id);
    const markdown = [
      isInRow
        ? `**${Excerpt.line(calledOf(known))}** wrote to me in ${Excerpt.line(called)}, where ${MOST_IN_ROW} messages in a row came from bots within an hour. I don’t answer bots there until a person writes, or some time has passed.`
        : `**${Excerpt.line(calledOf(known))}** wrote to me, and may not have anything done. I did not answer.`,
      Excerpt.start(text, 500).replaceAll(/^/gm, "> "),
    ].join("\n\n");
    const posted = yield* adapter.post(threadAt(direct), {
      markdown,
      ...(url === null || !adapter.descriptor.capabilities.has("buttons")
        ? {}
        : { actions: [linkButton({ label: "Show the message", url })] }),
    });
    const { capabilities } = adapter.descriptor;
    const place =
      kind === "channel" && capabilities.has("startThread")
        ? yield* adapter.startThread(message.thread, message.id)
        : message.thread;
    yield* noteLine(store, connection, direct, {
      messageId: posted.id,
      words: markdown,
      turnedAway: { who: known, place: ChatThread.toString(place), called, text: Excerpt.counted(text, LONGEST) },
    });
  });
});

import { ask } from "@loft/database/Store";
import { isImage } from "@loft/domain/Attachment";
import type { CallId } from "@loft/domain/CallId";
import type { ThreadId } from "@loft/domain/Thread";
import { isOffText } from "@loft/domain/TurnedOff";
import type { NotFound, Rejected } from "@loft/domain/error";
import type { Image } from "@loft/engine/Tool";
import { Work } from "@loft/plugin/server/Work";
import type { ChatError } from "effect/chat/ChatError";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import type { ChatConnection } from "../contract/Connections.ts";
import { ChatStore } from "./ChatStore.ts";
import { LARGEST_FILE, nameOf, saidIn, typeOf } from "./earlier.ts";
import { messageOf } from "./forwarding.ts";
import { refused } from "./handable.ts";
import { makeIsOff } from "./off.ts";
import { isPersonsOwn } from "./telling.ts";
import { makeTurnNow } from "./turnNow.ts";

export interface Fetched {
  readonly name: string;
  /** Where the agent has it. */
  readonly path: string;
  /** Set for what it can look at. */
  readonly image?: Image;
}

/** Gets the files of a message that an agent was told of. What came long ago or is large does not come by itself. */
export const makeFetching = Effect.fn("makeFetching")(function* (
  connections: Effect.Effect<ReadonlyArray<ChatConnection>>,
) {
  const store = yield* ChatStore;
  const work = yield* Work;
  const isOff = yield* makeIsOff();
  const turnOf = yield* makeTurnNow();

  return Effect.fn("Chat.fetchFiles")(function* (
    call: { readonly threadId: ThreadId; readonly callId: CallId },
    number: string,
  ): Effect.fn.Return<ReadonlyArray<Fetched>, Rejected | NotFound | ChatError> {
    const mark = yield* ask(store.marks.named(number.trim()));
    const tie = (yield* ask(store.ties.ofThread(call.threadId))).find(({ id }) => id === mark?.tieId);
    if (mark === undefined || tie === undefined) {
      return yield* refused("Give the number that the message has as `message`, just as it stands there.");
    }
    const turn = yield* turnOf(call.threadId);
    if (!turn.places.includes(tie.id) && !isPersonsOwn(turn)) {
      return yield* refused(`This turn is not from "${tie.name}", so nothing is fetched from there.`);
    }
    if (yield* isOff(tie.connectionId)) {
      return yield* refused(isOffText(`The chat of "${tie.name}"`));
    }
    const connection = (yield* connections).find(({ id }) => id === tie.connectionId);
    if (connection === undefined) {
      return yield* refused(`The service of "${tie.name}" is not connected now.`);
    }
    const message = yield* messageOf(connection, tie, mark.messageId);
    const { files } = yield* saidIn(connection, message);
    return yield* Effect.forEach([...message.attachments, ...files], (file) =>
      Effect.gen(function* () {
        const bytes = yield* Stream.mkUint8Array(
          connection.adapter.download(message.thread, file, { maxBytes: LARGEST_FILE }),
        );
        const kept = { name: nameOf(file), mimeType: typeOf(file) };
        const path = yield* work.put(call, { ...kept, bytes });
        return {
          name: kept.name,
          path,
          ...(isImage(kept) ? { image: { mimeType: kept.mimeType, bytes, isInText: true as const } } : {}),
        };
      }),
    );
  });
});

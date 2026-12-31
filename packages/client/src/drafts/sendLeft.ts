import { orTell } from "@loft/plugin/client/tell";
import { onFailed } from "@loft/utils/ending";
import * as Effect from "effect/Effect";

import { writeBack } from "#/drafts/writeBack.ts";
import { sentHere, sentOf } from "#/message/sent.ts";
import { goes, leftUnsent } from "#/message/unsent.ts";
import type { Unsent } from "#/message/unsent.ts";
import { threadNow } from "#/queries/broughtThreads.ts";
import { sendToThread } from "#/queries/threads.ts";

/** Puts one into the field of its thread again. That may be an old one, which is asked for first. */
const giveBack = ({ threadId, written }: Unsent) =>
  Effect.map(threadNow(threadId), (thread) => {
    if (thread !== undefined) {
      writeBack(thread, written);
    }
  });

const sendAgain = (unsent: Unsent) => {
  const { threadId, newId, message, written, at } = unsent;
  return sendToThread(threadId, { message, newId }).pipe(
    sentHere.whileSending(threadId, { ...sentOf(message, written, unsent), at }),
    onFailed(Effect.ignore(giveBack(unsent))),
    goes(unsent),
    orTell("Couldn't send your message"),
  );
};

/** Sends what pages before this one could not. */
export const sendLeft = Effect.flatMap(
  leftUnsent,
  Effect.forEach(sendAgain, { concurrency: "unbounded", discard: true }),
);

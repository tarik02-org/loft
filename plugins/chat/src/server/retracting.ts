import type { ChatAdapter } from "effect/chat/ChatAdapter";
import type { ChatError } from "effect/chat/ChatError";
import * as Effect from "effect/Effect";

import { threadAt } from "./store/ties.ts";
import type { TieId } from "./store/ties.ts";

/** Whether it is done, or never will be: what cannot be taken back now is not forgotten. */
const isDoneWith = (tie: TieId) =>
  Effect.matchEffect({
    onSuccess: () => Effect.succeed(true),
    onFailure: (error: ChatError) =>
      error.retry === "denied"
        ? Effect.as(Effect.logWarning("A chat kept a message", { table: "ties", row: tie, error }), true)
        : Effect.succeed(false),
  });

/** Takes messages of the bot back. Answers with those that are still there, to be tried again. */
export const retract = ({ delete: remove }: ChatAdapter, tie: TieId, place: string, ids: ReadonlyArray<string>) =>
  Effect.filter(ids, (id) => Effect.map(isDoneWith(tie)(remove(threadAt(place), id)), (isDone) => !isDone));

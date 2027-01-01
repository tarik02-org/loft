import type * as Thread from "@loft/domain/Thread";
import type { Reason } from "@loft/utils/Reason";
import * as Effect from "effect/Effect";

import { composers } from "#/message/composers.ts";
import type { Source } from "#/thread/find.ts";
import { mentionOf } from "#/thread/references.ts";
import { findReference } from "#/thread/showReference.ts";

/** Something to cite: a text of the conversation, or some of its words. */
export interface CitedPart {
  /** None for what is still being said, or what no thread has. */
  readonly source: Source | undefined;
  /** The words, and which they are of those that are the same there. */
  readonly selected?: { readonly words: string; readonly nth: number };
  /** What is quoted without a place. */
  readonly text: Effect.Effect<string, Reason>;
}

const found =
  (threadId: Thread.ThreadId) =>
  ({ source, selected, text }: CitedPart) =>
    source === undefined
      ? text
      : findReference({ threadId, ...source, ...selected }).pipe(
          Effect.map(mentionOf),
          Effect.catchTag(["NotFound", "ServerAway"], () => text),
        );

/** Cites what a conversation has, in the message field that was used last. */
export const cite = (threadId: Thread.ThreadId, parts: ReadonlyArray<CitedPart>): Effect.Effect<void, Reason> =>
  Effect.suspend(() => {
    const composer = composers.current();
    return Effect.forEach(parts, found(threadId), { concurrency: "unbounded" }).pipe(
      Effect.map((all) => {
        for (const words of all) {
          if (typeof words === "string") {
            composer?.insertQuote(words);
          }
        }
        // At last, as the person may say something of them at once.
        const mentions = all.flatMap((one) => (typeof one === "string" ? [] : [one]));
        if (mentions.length > 0) {
          composer?.insertCitations(mentions);
        }
      }),
    );
  });

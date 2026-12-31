import { SystemEntry } from "@earendil-works/pi-durable";
import type { Conversation, EntryDraft, EntryId } from "@earendil-works/pi-durable";

import * as Effect from "effect/Effect";

import { fromPi } from "./pi.ts";
import { brandId } from "./storage/brands.ts";

/** Loft was given it as the ID of an entry. */
export const entryId = (native: string | number): EntryId => brandId<EntryId>(Number(native));

/**
 * What the model knows at an entry, for a session of its own. Pi can fork a conversation too, but the fork stays in the
 * same session, which one process has open at a time: the threads of both could not work at once.
 */
export const contextAt = (conversation: Conversation, at: string) =>
  Effect.map(
    fromPi("read", (context) => conversation.context(context, { at: entryId(at) })),
    ({ entries, contributions }): ReadonlyArray<EntryDraft> =>
      entries.flatMap((entry, index) => {
        const model = contributions[index] ?? [];
        // A new session writes its prompt anew. What a summary stands for is not among the entries.
        return SystemEntry.is(entry) || model.length === 0
          ? []
          : [{ kind: entry.kind, model, ...(entry.data === undefined ? {} : { data: entry.data }) }];
      }),
  );

import { MemoryStorage } from "@earendil-works/pi-durable/storage/memory";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Context } from "@earendil-works/chord/context";
import type { CommitResult, ConversationId, EntryId, Seq, Storage } from "@earendil-works/pi-durable";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { brandId } from "./brands.ts";
import { Storages } from "./Storages.ts";
import type { StorageOptions } from "./Storages.ts";

const openIn = <E>(
  memory: MemoryStorage,
  { guard = Effect.void, onCommit, aroundCommit, onBroken }: StorageOptions<E, never>,
) => {
  let closed = false;
  const whileOpen = <A>(use: () => Promise<A>): Promise<A> =>
    closed ? Promise.reject(new Error("The storage is closed")) : use();
  const storage: Storage = {
    commit: (batches, receive, context) =>
      whileOpen(() =>
        Effect.runPromise(
          Effect.gen(function* () {
            yield* guard;
            const seqs: Array<Seq> = [];
            const result: CommitResult = yield* Effect.promise(() =>
              memory.commit(batches, (_, seq) => seqs.push(seq), context),
            );
            if (seqs.length > 0 && onCommit !== undefined) {
              yield* onCommit(seqs.map((seq, index) => ({ seq, writes: batches[index] ?? [] })));
            }
            for (const [index, seq] of seqs.entries()) {
              receive(index, seq);
            }
            return result;
          }).pipe(
            (store) => aroundCommit?.(batches, store) ?? store,
            Effect.tapCause(() => Effect.sync(() => onBroken?.())),
          ),
        ),
      ),
    mintId: () => whileOpen(() => memory.mintId()),
    conversation: (...asked) => whileOpen(() => memory.conversation(...asked)),
    scanConversations: (...asked) => whileOpen(() => memory.scanConversations(...asked)),
    // Overloaded: an entry of the session by ID, or one visible in a conversation.
    entry: (first: EntryId | ConversationId, second: EntryId | Context, third?: Context) =>
      whileOpen(() =>
        typeof second === "number"
          ? memory.entry(brandId<ConversationId>(first), second, third ?? BACKGROUND_CONTEXT)
          : memory.entry(brandId<EntryId>(first), second),
      ),
    findLatestHeadMarker: (...asked) => whileOpen(() => memory.findLatestHeadMarker(...asked)),
    scanEntries: (...asked) => whileOpen(() => memory.scanEntries(...asked)),
    task: (...asked) => whileOpen(() => memory.task(...asked)),
    scanTasks: (...asked) => whileOpen(() => memory.scanTasks(...asked)),
    submission: (...asked) => whileOpen(() => memory.submission(...asked)),
    scanSubmissions: (...asked) => whileOpen(() => memory.scanSubmissions(...asked)),
    submissionByRequest: (...asked) => whileOpen(() => memory.submissionByRequest(...asked)),
    findDocument: (...asked) => whileOpen(() => memory.findDocument(...asked)),
    document: (...asked) => whileOpen(() => memory.document(...asked)),
    scanDocuments: (...asked) => whileOpen(() => memory.scanDocuments(...asked)),
    close: () => {
      closed = true;
      return Promise.resolve();
    },
  };
  return storage;
};

/**
 * `Storages` in memory, by what Pi itself has for that. The sessions outlive who opens them. What was committed stays
 * where `onCommit` fails, which PostgreSQL would take back.
 */
export const storagesTest = (sessions = new Map<string, MemoryStorage>()) =>
  Layer.succeed(Storages, {
    has: (sessionId) => Effect.sync(() => sessions.has(sessionId)),
    open: (options) =>
      Effect.sync(() => {
        const memory = sessions.get(options.sessionId) ?? new MemoryStorage();
        sessions.set(options.sessionId, memory);
        return openIn(memory, options);
      }),
    remove: (sessionId) => Effect.sync(() => void sessions.delete(sessionId)),
  });

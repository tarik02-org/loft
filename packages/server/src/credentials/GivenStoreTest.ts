import type { CredentialRef } from "@loft/domain/Credential";
import type { CredentialGrant } from "@loft/domain/CredentialGrant";
import type { ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { GivenStore } from "./GivenStore.ts";

/** The thread that each works for, or whose agent has started it. */
type Threads = ReadonlyMap<ThreadId, { readonly begunFrom?: ThreadId | undefined }>;

const isOf = (threadId: ThreadId, ref: CredentialRef) => (one: CredentialGrant) =>
  one.threadId === threadId && one.ref === ref;

/** `GivenStore` in memory, for these threads. */
export const givenStoreTest = (threads: Threads) =>
  Layer.sync(GivenStore, () => {
    let grants: ReadonlyArray<CredentialGrant> = [];
    const lineOf = (id: ThreadId): ReadonlyArray<ThreadId> => {
      const from = threads.get(id)?.begunFrom;
      return from === undefined ? [id] : [id, ...lineOf(from)];
    };
    return {
      add: (threadId, ref) =>
        Effect.map(Clock.currentTimeMillis, (givenAt) => {
          if (!grants.some(isOf(threadId, ref))) {
            grants = [...grants, { threadId, ref, givenAt }];
          }
        }),
      here: (threadId) =>
        Effect.sync(() => {
          const line = lineOf(threadId);
          return new Set(grants.filter((one) => line.includes(one.threadId)).map(({ ref }) => ref));
        }),
      line: (threadId) => Effect.sync(() => new Set(lineOf(threadId))),
      all: Effect.sync(() =>
        grants.toSorted((one, other) => other.givenAt - one.givenAt || (one.ref < other.ref ? -1 : 1)),
      ),
      remove: (threadId, ref) =>
        Effect.sync(() => {
          grants = grants.filter((one) => !isOf(threadId, ref)(one));
        }),
    };
  });

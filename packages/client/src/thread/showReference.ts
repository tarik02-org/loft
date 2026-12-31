import { loft } from "#/connection/rpc.ts";
import type { Fragment, Selected } from "@loft/domain/Reference";
import type * as Thread from "@loft/domain/Thread";
import { orAway } from "@loft/plugin/client/ask";
import * as Effect from "effect/Effect";

import { wantedInThread } from "#/thread/wanted.ts";

export const findReference = (selected: Selected) => orAway(loft["references.find"](selected));
export const readReference = ({ threadId, position, path, start, end }: Fragment) =>
  orAway(loft["references.read"]({ threadId, position, path, start, end }));

/** Has the thread show a place and mark its words, in the version that has it. The thread is opened at any rate. */
export const showReference = (fragment: Fragment, openThread: (id: Thread.ThreadId) => void): Effect.Effect<void> =>
  readReference(fragment).pipe(
    Effect.map(({ reference, place, nth, isWhole, branchId }) => {
      wantedInThread.want(fragment.threadId, {
        place,
        words: [],
        ...(isWhole
          ? {}
          : {
              quote: { words: reference.words, nth, isAnswer: place._tag === "Call" && reference.path === "/text" },
            }),
        ...(branchId === null ? {} : { branchId }),
      });
    }),
    Effect.ignore,
    Effect.andThen(
      Effect.sync(() => {
        openThread(fragment.threadId);
      }),
    ),
  );

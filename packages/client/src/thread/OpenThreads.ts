import type { ThreadId } from "@loft/domain/Thread";
import { useFork } from "@loft/plugin/client/effects";
import { useService } from "@loft/plugin/host/services";
import { makeRunning } from "@loft/utils/byItself";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FiberHandle from "effect/FiberHandle";
import * as Layer from "effect/Layer";
import * as RcMap from "effect/RcMap";
import type * as Scope from "effect/Scope";
import { useState } from "react";

import { makeThread } from "#/thread/openThread.ts";
import type { OpenThread } from "#/thread/openThread.ts";
import { gapAt } from "#/thread/threadView.ts";

/** How long a thread that was asked for ahead waits for its page. */
const PATIENCE = "10 seconds";

interface Made extends OpenThread, Pick<ReturnType<typeof makeThread>, "begin" | "isReady" | "lastKnown"> {}

/** The threads that the page has, and which of them somebody follows. */
export class OpenThreads extends Context.Service<
  OpenThreads,
  {
    /** One for a page, which draws with it at once. It is that which was asked for ahead, if there is one. */
    readonly open: (threadId: ThreadId, from: number | undefined) => OpenThread;
    /** Follows it for its page, for as long as the scope is there. */
    readonly show: (thread: OpenThread) => Effect.Effect<void, never, Scope.Scope>;
    /**
     * Asks for a thread as its address is gone to. Its page comes only when the tabs of its project are known, and would
     * ask for it one trip later. One that has its page already is only shown.
     */
    readonly ahead: (threadId: ThreadId) => Effect.Effect<void>;
    /** Ends once a thread that was asked for can be shown as it is now; nothing if there is nothing to wait for. */
    readonly readyAhead: (threadId: ThreadId) => Effect.Effect<void> | undefined;
    /**
     * Reads a thread that somebody is about to open, as they point at it: from this device, and only where that has
     * nothing of it, and it may be asked, from the server.
     */
    readonly read: (threadId: ThreadId, mayAsk: boolean) => Effect.Effect<void>;
  }
>()("@loft/client/OpenThreads") {
  static readonly layer = Layer.effect(
    OpenThreads,
    Effect.gen(function* () {
      const run = yield* makeRunning();
      const waiting = yield* FiberHandle.make<void, never>();
      /** Those that somebody hears of now. */
      const followed = new Set<Made>();
      /** What was made last of each, for as long as somebody has it: a page that is not shown has all that was read in it. */
      const made = new Map<ThreadId, WeakRef<Made>>();
      /** Those that a page had. Whoever takes one is another page, which needs only what is around its place. */
      const had = new WeakSet<OpenThread>();
      let ahead: Made | undefined;
      /** What was read last for who may open it, so that it is not thrown away before. */
      let lately: Made | undefined;

      const lives = yield* RcMap.make({
        lookup: ({ thread, live }: { readonly thread: Made; readonly live: ReturnType<typeof makeThread>["live"] }) =>
          Effect.andThen(
            Effect.acquireRelease(
              Effect.sync(() => followed.add(thread)),
              () => Effect.sync(() => followed.delete(thread)),
            ),
            live,
          ),
      });
      const make = (threadId: ThreadId, from: number | undefined): Made => {
        const { live, ...rest } = makeThread({
          threadId,
          from,
          run,
          onGone: () => {
            if (ahead === thread) {
              run(drop);
            }
          },
        });
        const thread: Made = { ...rest, follow: Effect.suspend(() => RcMap.get(lives, key)) };
        const key = Equal.byReferenceUnsafe({ thread, live });
        made.set(threadId, new WeakRef(thread));
        return thread;
      };
      const lastOf = (threadId: ThreadId) => made.get(threadId)?.deref() ?? make(threadId, undefined);
      const isFollowed = (threadId: ThreadId) => [...followed].some((one) => one.threadId === threadId);
      const drop = Effect.suspend(() => {
        ahead = undefined;
        return FiberHandle.clear(waiting);
      });
      const askAhead = Effect.fn("OpenThreads.ahead")((threadId: ThreadId) =>
        Effect.suspend(() => {
          if (ahead?.threadId === threadId || isFollowed(threadId)) {
            return Effect.void;
          }
          const thread = lastOf(threadId);
          ahead = thread;
          return FiberHandle.run(
            waiting,
            Effect.andThen(thread.follow, Effect.sleep(PATIENCE)).pipe(
              Effect.scoped,
              Effect.ensuring(
                Effect.sync(() => {
                  if (ahead === thread) {
                    ahead = undefined;
                  }
                }),
              ),
            ),
          );
        }),
      );

      const open = (threadId: ThreadId, from: number | undefined) => {
        if (
          ahead?.threadId === threadId &&
          !had.has(ahead) &&
          // It begins with the last turns, and somebody may have been reading further up.
          (from === undefined || gapAt(ahead.lastKnown(), from) === undefined)
        ) {
          ahead.stayAt(from);
          return ahead;
        }
        return make(threadId, from);
      };

      const show = Effect.fnUntraced(function* (thread: OpenThread) {
        had.add(thread);
        yield* thread.follow;
        if (ahead?.threadId === thread.threadId) {
          yield* drop;
        }
      });

      const readyAhead = (threadId: ThreadId) => {
        // A page that is drawn behind the one that is shown has taken it over by then.
        const thread = ahead?.threadId === threadId ? ahead : [...followed].find((one) => one.threadId === threadId);
        return thread === undefined || thread.isReady()
          ? undefined
          : Effect.callback<void>((resume) => {
              const look = () => {
                if (thread.isReady()) {
                  resume(Effect.void);
                }
              };
              const leave = thread.view.subscribe(look);
              look();
              return Effect.sync(leave);
            });
      };

      const read = Effect.fnUntraced(function* (threadId: ThreadId, mayAsk: boolean) {
        return yield* Effect.sync(() => {
          if (isFollowed(threadId)) {
            return;
          }
          const thread = lastOf(threadId);
          lately = thread;
          // Also once they point at something else: they may come back to it.
          run(
            Effect.flatMap(thread.begin, (isThere) =>
              !isThere && mayAsk && lately === thread ? askAhead(threadId) : Effect.void,
            ),
          );
        });
      });

      return OpenThreads.of({ open, show, ahead: askAhead, readyAhead, read });
    }),
  );
}

/** The component must be keyed by the thread. */
export function useOpenThread(threadId: ThreadId, from: number | undefined): OpenThread {
  const threads = useService(OpenThreads);
  const [thread] = useState(() => threads.open(threadId, from));
  useFork(() => threads.show(thread), [threads, thread]);
  return thread;
}

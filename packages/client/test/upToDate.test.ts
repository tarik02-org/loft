import { BranchId, ThreadId } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Stream from "effect/Stream";
import { layer } from "@effect/vitest";
import { expect, vi } from "vite-plus/test";

import { queryClient } from "#/connection/client.ts";
import { runIn } from "#/connection/place.ts";
import type * as Rpc from "#/connection/rpc.ts";
import { queries } from "#/queries/lists.ts";
import { placeOf } from "#/testing/place.ts";
import { itemAt, says, turnOf } from "#/testing/turns.ts";
import { OpenThreads } from "#/thread/OpenThreads.ts";
import { keptThread } from "#/thread/keptThread.ts";
import { EMPTY } from "#/thread/threadView.ts";

const branchId = BranchId.make("main");
const BEFORE = turnOf([itemAt(1, { _tag: "User", text: "When is high water?" }), itemAt(2, says("At noon."))]);
const SINCE = turnOf([itemAt(3, { _tag: "User", text: "And low water?" }), itemAt(4, says("At six."))]);
const NEWS: ReadonlyArray<Thread.ThreadEvent> = [
  { _tag: "Turns", branchId, after: 2, turns: [{ ...SINCE, first: 3 }] },
  { _tag: "State", state: "idle" },
  { _tag: "Live", live: { partial: null, tools: [] } },
];

/** The server answers once this is open, and what was asked in the thread once `asked` is. */
const { answers } = vi.hoisted(() => ({
  answers: {
    latch: undefined as Latch.Latch | undefined,
    asked: undefined as Latch.Latch | undefined,
    /** Whether the page has heard all of the thread. */
    isHeard: false,
  },
}));
vi.mock("#/connection/rpc.ts", async (original) => ({
  ...(await original<typeof Rpc>()),
  loft: {
    "requests.ofThread": () => Effect.as(answers.asked?.await ?? Effect.void, []),
    "threads.events": () =>
      Stream.concat(
        Stream.unwrap(Effect.as(answers.latch?.await ?? Effect.void, Stream.fromIterable(NEWS))),
        // It is asked for once all before it was taken.
        Stream.unwrap(
          Effect.sync(() => {
            answers.isHeard = true;
            return Stream.never;
          }),
        ),
      ),
  },
  following: (stream: () => Stream.Stream<unknown, unknown>, use: (value: unknown) => Effect.Effect<void>) =>
    Effect.ignore(Stream.runForEach(stream(), use)),
}));

runIn(placeOf());

/** Opens a thread that this device has as it was at 1, and the lists as it was `at` another time. */
const opened = Effect.fnUntraced(function* (id: string, at: number, state: Thread.ThreadState = "idle") {
  const threadId = ThreadId.make(id);
  answers.asked = undefined;
  yield* keptThread(threadId).write({ ...EMPTY, branchId, gaps: [], turns: [BEFORE] }, 1);
  // Only what is asked of it here.
  queryClient.setQueryData(queries.threads.queryKey, [{ id: threadId, state, updatedAt: at }] as never);
  answers.latch = yield* Latch.make();
  const thread = (yield* OpenThreads).open(threadId, undefined);
  /** The last position in it, each time that there is something else to see. */
  const seen: Array<number> = [];
  const look = () => {
    seen.push(thread.view.getState().turns.at(-1)?.items.at(-1)?.position ?? 0);
  };
  thread.view.subscribe(look);
  yield* thread.follow;
  const sees = (last: number) =>
    Effect.sync(() => seen.at(-1)).pipe(waitUntil(`it to end with ${last}`, (now) => now === last));
  return { thread, seen, sees, answer: answers.latch.open };
});

layer(OpenThreads.layer, { excludeTestServices: true })((it) => {
  it.effect("shows what this device has at once where nothing has happened since", () =>
    Effect.gen(function* () {
      const { seen, sees, answer } = yield* opened("quiet", 1);
      yield* sees(2);
      yield* answer;
      yield* sees(4);
      expect(seen).toEqual([2, 4]);
    }).pipe(Effect.scoped),
  );

  it.effect("waits for what has happened since, and shows all of it in one go", () =>
    Effect.gen(function* () {
      const threads = yield* OpenThreads;
      const { thread, seen, sees, answer } = yield* opened("more", 2);
      const ready = threads.readyAhead(thread.threadId);
      expect(ready).toBeDefined();
      yield* answer;
      yield* ready ?? Effect.void;
      yield* sees(4);
      expect(seen).toEqual([4]);
      expect(thread.view.getState()).toMatchObject({ turns: [{ first: 1 }, { first: 3 }], state: "idle" });
      expect(threads.readyAhead(thread.threadId)).toBeUndefined();
      // Who sees it for the first time sees nothing of it come.
      expect(thread.isUpToDate()).toBe(false);
      yield* Effect.sync(thread.isUpToDate).pipe(waitUntil("what comes to be new", (is) => is));
    }).pipe(Effect.scoped),
  );

  it.effect("comes with what was asked in it, so that no card comes later", () =>
    Effect.gen(function* () {
      const asked = yield* Latch.make();
      const threadId = ThreadId.make("asked");
      answers.asked = asked;
      yield* keptThread(threadId).write({ ...EMPTY, branchId, gaps: [], turns: [BEFORE] }, 1);
      queryClient.setQueryData(queries.threads.queryKey, [{ id: threadId, state: "running", updatedAt: 2 }] as never);
      answers.latch = undefined;
      const thread = (yield* OpenThreads).open(threadId, undefined);
      const last = () => thread.view.getState().turns.at(-1)?.items.at(-1)?.position;
      /** Whether it was known what was asked, each time that there was something else to see. */
      const isKnown: Array<boolean> = [];
      thread.view.subscribe(() => {
        isKnown.push(queryClient.getQueryData(["requests", threadId]) !== undefined);
      });
      answers.isHeard = false;
      yield* thread.follow;
      yield* Effect.sync(() => answers.isHeard).pipe(waitUntil("the thread to be heard", (is) => is));
      yield* asked.open;
      yield* Effect.sync(last).pipe(waitUntil("all of it", (now) => now === 4));
      expect(isKnown).toEqual([true]);
    }).pipe(Effect.scoped),
  );

  it.effect("shows what this device has all the same where the server takes long", () =>
    Effect.gen(function* () {
      const { seen, sees } = yield* opened("slow", 1, "running");
      expect(seen).toEqual([]);
      yield* sees(2);
    }).pipe(Effect.scoped),
  );
});

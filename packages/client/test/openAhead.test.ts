import { NotFound } from "@loft/domain/error";
import { ThreadId } from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { layer } from "@effect/vitest";
import { beforeEach, expect, vi } from "vite-plus/test";

import { runIn } from "#/connection/place.ts";
import type * as Rpc from "#/connection/rpc.ts";
import { placeOf } from "#/testing/place.ts";
import { OpenThreads } from "#/thread/OpenThreads.ts";

/** Which threads the server was asked for the events of, and which of these are still followed. */
const { asked, followed, gone } = vi.hoisted(() => ({
  asked: new Array<string>(),
  followed: new Set<string>(),
  /** Those that the server has no more. */
  gone: new Set<string>(),
}));
vi.mock("#/connection/rpc.ts", async (original) => ({
  ...(await original<typeof Rpc>()),
  loft: {
    "threads.events": ({ threadId }: { readonly threadId: string }) => {
      asked.push(threadId);
      if (gone.has(threadId)) {
        // As over a network, never within the call that asked: whoever asks ahead has noted it by then.
        return Stream.unwrap(Effect.as(Effect.yieldNow, Stream.fail(new NotFound({ entity: "Thread", id: threadId }))));
      }
      followed.add(threadId);
      return Stream.ensuring(
        Stream.never,
        Effect.sync(() => {
          followed.delete(threadId);
        }),
      );
    },
  },
  following: (stream: () => Stream.Stream<unknown, unknown>) => Effect.ignore(Stream.runDrain(stream())),
}));

beforeEach(() => {
  asked.length = 0;
});
// What this device has is looked at before the server is asked.
runIn(placeOf());
/** Waits until these were asked for, in this order. */
const areAsked = (all: ReadonlyArray<string>) =>
  Effect.sync(() => [...asked]).pipe(waitUntil(`asks for ${all.join(", ")}`, (now) => Equal.equals(now, [...all])));
const areFollowed = (all: ReadonlyArray<string>) =>
  Effect.sync(() => [...followed]).pipe(
    waitUntil(`${all.join(", ")} to be followed`, (now) => Equal.equals(now, [...all])),
  );

const [first, second] = [ThreadId.make("first"), ThreadId.make("second")];

layer(OpenThreads.layer, { excludeTestServices: true })((it) => {
  it.effect("asks once for a thread that several follow, until none does", () =>
    Effect.gen(function* () {
      const thread = (yield* OpenThreads).open(first, undefined);
      const [one, other] = [yield* Scope.make(), yield* Scope.make()];
      yield* Scope.provide(thread.follow, one);
      yield* Scope.provide(thread.follow, other);
      yield* areAsked([first]);
      yield* Scope.close(one, Exit.void);
      expect(followed.has(first)).toBe(true);
      yield* Scope.close(other, Exit.void);
      yield* areFollowed([]);
    }),
  );

  it.effect("asks ahead only for the thread that was gone to last, and not for one that is open", () =>
    Effect.gen(function* () {
      const threads = yield* OpenThreads;
      yield* threads.ahead(first);
      yield* threads.ahead(first);
      yield* threads.ahead(second);
      // The first one may have been asked for already. It is given up all the same.
      yield* areFollowed([second]);
      const before = [...asked];
      expect(before.filter((id) => id === second)).toHaveLength(1);

      yield* threads.open(first, undefined).follow;
      yield* threads.ahead(first);
      yield* areAsked([...before, first]);
    }).pipe(Effect.scoped),
  );

  it.effect("gives a page the thread that was asked for ahead, and lets go of it with that page", () =>
    Effect.gen(function* () {
      const threads = yield* OpenThreads;
      const fourth = ThreadId.make("fourth");
      yield* threads.ahead(fourth);
      const page = yield* Scope.make();
      yield* Scope.provide(threads.show(threads.open(fourth, undefined)), page);
      yield* areAsked([fourth]);
      expect(followed.has(fourth)).toBe(true);
      yield* Scope.close(page, Exit.void);
      yield* Effect.sync(() => followed.has(fourth)).pipe(waitUntil("nobody to follow it", (is) => !is));
      expect(asked).toEqual([fourth]);
    }),
  );

  it.effect(
    "asks the server for a thread that somebody points at only where this device has nothing of it, and it may",
    () =>
      Effect.gen(function* () {
        const threads = yield* OpenThreads;
        const [third, fifth] = [ThreadId.make("third"), ThreadId.make("fifth")];
        yield* threads.read(third, false);
        // It is looked for on this device meanwhile, which takes as long for another one.
        yield* threads.read(fifth, true);
        yield* areAsked([fifth]);
        expect(asked).not.toContain(third);
        yield* threads.read(third, true);
        yield* areAsked([fifth, third]);
      }),
  );

  it.effect("asks anew for a thread that was refused, as its project may be restored by then", () =>
    Effect.gen(function* () {
      const threads = yield* OpenThreads;
      const deleted = ThreadId.make("deleted");
      gone.add(deleted);
      yield* threads.ahead(deleted);
      yield* areAsked([deleted]);
      gone.delete(deleted);
      yield* Effect.andThen(
        threads.ahead(deleted),
        Effect.sync(() => [...followed]),
      ).pipe(waitUntil("it to be followed", (now) => Equal.equals(now, [deleted])));
      expect(asked).toEqual([deleted, deleted]);
    }),
  );
});

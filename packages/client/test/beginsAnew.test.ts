import { BranchId, ThreadId } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import { RpcClientDefect, RpcClientError } from "effect/rpc/RpcClientError";
import * as Stream from "effect/Stream";
import { expect, vi } from "vite-plus/test";

import { runIn } from "#/connection/place.ts";
import type * as Rpc from "#/connection/rpc.ts";
import { placeOf } from "#/testing/place.ts";
import { itemAt, says, turnOf, userAt } from "#/testing/turns.ts";
import { OpenThreads } from "#/thread/OpenThreads.ts";

// A thread of which more was missed than is told at once: what the server tells then, and what is read in it.

const LOST = new RpcClientError({ reason: new RpcClientDefect({ message: "lost", cause: undefined }) });
type Window = Effect.Effect<Thread.Window, RpcClientError>;
const { server } = vi.hoisted(() => ({
  server: {
    events: undefined as Queue.Queue<Thread.ThreadEvent> | undefined,
    /** What is answered to who asks what is around a place, one after another. */
    windows: [] as Array<Window>,
    asked: [] as Array<unknown>,
  },
}));
vi.mock("#/connection/rpc.ts", async (original) => ({
  ...(await original<typeof Rpc>()),
  loft: {
    "requests.ofThread": () => Effect.succeed([]),
    "threads.heads": () => Effect.succeed([]),
    "threads.events": () => (server.events === undefined ? Stream.never : Stream.fromQueue(server.events)),
    "threads.window": ({ around }: { readonly around: number }) =>
      Effect.suspend(() => {
        server.asked.push(around);
        return server.windows.shift() ?? Effect.never;
      }),
  },
  following: (stream: () => Stream.Stream<unknown, unknown>, use: (value: unknown) => Effect.Effect<void>) =>
    Effect.ignore(Stream.runForEach(stream(), use)),
}));

runIn(placeOf());

const branchId = BranchId.make("main");
const turnAt = (first: number) =>
  turnOf([userAt(first, `Question ${first}`), itemAt(first + 1, says(`Answer ${first}`))], { ordinal: first });
const turnsFrom = (first: number, last: number) =>
  Array.from({ length: (last - first) / 2 + 1 }, (_, index) => turnAt(first + index * 2));
const REST: ReadonlyArray<Thread.ThreadEvent> = [
  { _tag: "State", state: "idle" },
  { _tag: "Live", live: { partial: null, tools: [] } },
];
const ANEW: ReadonlyArray<Thread.ThreadEvent> = [
  { _tag: "Turns", branchId, after: 1000, turns: turnsFrom(1001, 1003), isAnew: true },
  ...REST,
];
const windowOf = (first: number, last: number, upTo = last + 1): Thread.Window => ({
  after: first - 1,
  upTo,
  goesOn: false,
  turns: turnsFrom(first, last),
  later: [],
});

/** A thread that has 40 positions, after which the page was away. */
const opened = Effect.fnUntraced(function* (id: string) {
  const events = yield* Queue.unbounded<Thread.ThreadEvent>();
  server.events = events;
  server.windows = [];
  server.asked = [];
  const thread = (yield* OpenThreads).open(ThreadId.make(id), undefined);
  /** The places at which turns begin, each time that there is something else to see. */
  const seen: Array<ReadonlyArray<number>> = [];
  const firsts = () => thread.view.getState().turns.map(({ first }) => first);
  yield* thread.follow;
  const has = (what: string, isSo: (now: ReadonlyArray<number>) => boolean) =>
    Effect.sync(firsts).pipe(waitUntil(what, isSo));
  yield* Queue.offerAll(events, [{ _tag: "Turns", branchId, after: 0, turns: turnsFrom(1, 39) }, ...REST]);
  yield* has("all before", (now) => now.length === 20);
  thread.view.subscribe(() => {
    seen.push(firsts());
  });
  return {
    thread,
    seen,
    has,
    firsts,
    comesBack: Queue.offerAll(events, ANEW),
    isAsked: (times: number) =>
      Effect.sync(() => server.asked.length).pipe(waitUntil(`question ${times}`, (count) => count === times)),
  };
});

layer(OpenThreads.layer, { excludeTestServices: true })((it) => {
  it.effect("has only the last turns for who was at the end, and what is above is to be read", () =>
    Effect.gen(function* () {
      const { thread, seen, has, comesBack } = yield* opened("end");
      yield* comesBack;
      yield* has("the end", (now) => now.at(-1) === 1003);
      expect(new Set(seen.map((now) => now.join()))).toEqual(new Set(["1001,1003"]));
      expect(thread.view.getState().gaps).toEqual([{ after: 0, upTo: 1000 }]);
      expect(server.asked).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("leaves who reads further up what they read until what is around it is here with the end", () =>
    Effect.gen(function* () {
      const { thread, seen, has, firsts, comesBack, isAsked } = yield* opened("up");
      thread.stayAt(9);
      server.windows = [Effect.fail(LOST), Effect.succeed(windowOf(7, 13))];
      yield* comesBack;
      yield* isAsked(1);
      expect(firsts()).toHaveLength(20);
      yield* has("the end", (now) => now.at(-1) === 1003);
      // At once, and with nothing in between.
      expect(new Set(seen.map((now) => now.join()))).toEqual(new Set(["7,9,11,13,1001,1003"]));
      expect(thread.view.getState().gaps).toEqual([
        { after: 0, upTo: 6 },
        { after: 14, upTo: 1000 },
      ]);
      expect(server.asked).toEqual([9, 9]);
    }).pipe(Effect.scoped),
  );

  it.effect("has no gap, and nothing twice, where what is around them reaches the end", () =>
    Effect.gen(function* () {
      const { thread, has, comesBack } = yield* opened("touches");
      thread.stayAt(39);
      server.windows = [
        Effect.succeed({ ...windowOf(37, 41), turns: [turnAt(37), turnAt(39), turnAt(999), turnAt(1001)], upTo: 1002 }),
      ];
      yield* comesBack;
      yield* has("the end", (now) => now.at(-1) === 1003);
      expect(thread.view.getState().gaps).toEqual([{ after: 0, upTo: 36 }]);
      expect(thread.view.getState().turns.map(({ first }) => first)).toEqual([37, 39, 999, 1001, 1003]);
    }).pipe(Effect.scoped),
  );

  it.effect("goes by where they are by then: at another place, or at the end", () =>
    Effect.gen(function* () {
      const { thread, seen, has, comesBack } = yield* opened("moves");
      const moves = (to: number | undefined, window: Thread.Window): Window =>
        Effect.sync(() => {
          thread.stayAt(to);
          return window;
        });
      thread.stayAt(9);
      server.windows = [moves(21, windowOf(7, 13)), moves(undefined, windowOf(19, 25))];
      yield* comesBack;
      yield* has("the end", (now) => now.at(-1) === 1003);
      expect(server.asked).toEqual([9, 21]);
      expect(new Set(seen.map((now) => now.join()))).toEqual(new Set(["1001,1003"]));
    }).pipe(Effect.scoped),
  );

  it.effect("goes to the end where the thread does not show any more what they read", () =>
    Effect.gen(function* () {
      const { thread, has, comesBack } = yield* opened("gone");
      let times = 0;
      thread.onPlaceGone(() => {
        times += 1;
      });
      thread.stayAt(10);
      // As after the message before it was written anew.
      server.windows = [Effect.succeed({ ...windowOf(7, 7), turns: [turnAt(7), turnAt(901)], upTo: 902 })];
      yield* comesBack;
      yield* has("the end alone", (now) => now.join() === "1001,1003");
      expect(times).toBe(1);
    }).pipe(Effect.scoped),
  );

  it.effect("goes to the end also where a higher number was of another version", () =>
    Effect.gen(function* () {
      const { thread, has, comesBack } = yield* opened("other version");
      let times = 0;
      thread.onPlaceGone(() => {
        times += 1;
      });
      thread.stayAt(2000);
      server.windows = [Effect.succeed({ ...windowOf(1001, 1003), upTo: null })];
      yield* comesBack;
      yield* has("the end alone", (now) => now.join() === "1001,1003");
      expect(times).toBe(1);
    }).pipe(Effect.scoped),
  );

  it.effect("is told of what comes after that as before", () =>
    Effect.gen(function* () {
      const { thread, has, comesBack, firsts } = yield* opened("goes on");
      yield* comesBack;
      yield* has("the end", (now) => now.at(-1) === 1003);
      const { events } = server;
      if (events !== undefined) {
        yield* Queue.offerAll(events, [{ _tag: "Turns", branchId, after: 1004, turns: [turnAt(1005)] }, ...REST]);
      }
      yield* has("the next turn", (now) => now.at(-1) === 1005);
      yield* Effect.sync(firsts).pipe(stays((now) => now.join() === "1001,1003,1005"));
      expect(thread.view.getState().gaps).toEqual([{ after: 0, upTo: 1000 }]);
    }).pipe(Effect.scoped),
  );
});

import type { SessionId } from "@loft/domain/Auth";
import { ChannelId, MANY } from "@loft/domain/Notification";
import type { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { NotificationStore } from "../../../src/notifications/NotificationStore.ts";
import type { Sending } from "../../../src/notifications/NotificationStore.ts";

/** Threads that are noted and browsers where somebody signed in, wherever they are kept. */
export class NotificationGround extends Context.Service<
  NotificationGround,
  {
    /** One whose agent has just come to rest, which is noted. */
    readonly rested: (more?: { readonly parentId?: ThreadId }) => Effect.Effect<ThreadId>;
    /** It comes to rest once more. */
    readonly restsAgain: (id: ThreadId) => Effect.Effect<void>;
    /** Signed in for so long. */
    readonly session: (lasts?: number) => Effect.Effect<SessionId>;
    readonly later: (time: number) => Effect.Effect<void>;
  }
>()("@loft/server/test/NotificationGround") {}

export const HOUR = 3_600_000;
const MANY_THREADS = 1000;
export const NEWS = { kind: "done", about: "done:1", title: "Tides", body: "Finished", path: "/" } as const;
export const TOLD = { isMany: false, isSeen: false };
/** A plugin with a channel. */
const TIDE = ChannelId.make("tide");
const keyOf = (name: string) => ({ public: name, sealed: new TextEncoder().encode(name) });
export const browserOf = (name: string, sessionId: SessionId, isNew = true) => ({
  address: { endpoint: `https://push.example/${name}`, p256dh: "point", auth: "auth" },
  userAgent: name,
  origin: "https://loft.example",
  sessionId,
  isNew,
});

const isStanding = (id: ThreadId) =>
  Effect.flatMap(NotificationStore, (store) =>
    Effect.map(store.standing, (all) => all.some(({ threadId }) => threadId === id)),
  );

/** What a store of notifications promises, wherever it keeps them. */
export const notificationStoreContract = <E>(where: Layer.Layer<NotificationStore | NotificationGround, E>) => {
  layer(where)("a store of notifications", (it) => {
    const rested = Effect.flatMap(NotificationGround, (ground) => ground.rested());
    const later = (time: number) => Effect.flatMap(NotificationGround, (ground) => ground.later(time));
    const add = Effect.fnUntraced(function* (name: string, isNew = true, by?: SessionId) {
      const [store, { session }] = [yield* NotificationStore, yield* NotificationGround];
      const sessionId = by ?? (yield* session());
      const isThere = yield* store.addDevice(browserOf(name, sessionId, isNew));
      yield* later(1000);
      return { sessionId, isThere };
    });
    /** Of these browsers alone, as other tests of the file have theirs. */
    const devicesOf = Effect.fnUntraced(function* (names: ReadonlyArray<string>, here?: SessionId) {
      const all = yield* (yield* NotificationStore).devices(here);
      return all.filter(({ userAgent }) => names.includes(userAgent));
    });
    /** With only one browser, so that each is on its way once. */
    const alone = Effect.gen(function* () {
      const store = yield* NotificationStore;
      yield* Effect.forEach(yield* store.devices(undefined), ({ id }) => store.removeDevice(id));
      yield* add("alone");
    });
    const send = Effect.fnUntraced(function* (id: ThreadId, how = TOLD) {
      const store = yield* NotificationStore;
      const toldId = yield* store.tell(id, NEWS, how);
      yield* store.queue({ tag: how.isMany ? MANY : id, toldId, isQuiet: false, kind: NEWS.kind });
      return toldId;
    });
    const claim = Effect.flatMap(NotificationStore, (store) => store.claim(8, HOUR));
    const claimed = Effect.map(claim, (all) => all.map(({ toldId, tries }) => [toldId, tries]));

    it.effect("has one key, the one of the first server, and forgets the browsers with it", () =>
      Effect.gen(function* () {
        const store = yield* NotificationStore;
        const none = yield* store.key;
        yield* store.addKey(keyOf("first"));
        yield* store.addKey(keyOf("second"));
        yield* add("tied");
        yield* store.dropKey(keyOf("second"));
        const kept = { key: yield* store.key, devices: (yield* devicesOf(["tied"])).length };
        yield* store.dropKey(keyOf("first"));
        expect(none).toBeUndefined();
        expect(kept).toEqual({ key: keyOf("first"), devices: 1 });
        expect([yield* store.key, yield* devicesOf(["tied"])]).toEqual([undefined, []]);
      }),
    );

    it.effect("has each browser once, the newest first, and says which one asks and whose sign-in ran out", () =>
      Effect.gen(function* () {
        const { session } = yield* NotificationGround;
        const { sessionId } = yield* add("laptop");
        yield* add("phone", true, yield* session(HOUR));
        yield* add("laptop", true, sessionId);
        yield* later(2 * HOUR);
        const all = yield* devicesOf(["laptop", "phone"], sessionId);
        expect(all.map(({ userAgent, isHere, hasExpired, toldAt }) => [userAgent, isHere, hasExpired, toldAt])).toEqual(
          [
            ["phone", false, true, null],
            ["laptop", true, false, null],
          ],
        );
        expect((yield* devicesOf(["laptop"])).map(({ isHere }) => isHere)).toEqual([false]);
      }),
    );

    it.effect("has one address for each sign-in, and knows a browser again that signed in anew", () =>
      Effect.gen(function* () {
        const { sessionId } = yield* add("old address");
        yield* add("new address", true, sessionId);
        const [before] = yield* devicesOf(["old address", "new address"]);
        const { sessionId: anew } = yield* add("new address");
        const after = yield* devicesOf(["old address", "new address"], anew);
        expect(before?.userAgent).toBe("new address");
        expect(after).toMatchObject([{ id: before?.id, userAgent: "new address", isHere: true }]);
      }),
    );

    it.effect("takes no browser again by itself that was removed, but says of one that it is there", () =>
      Effect.gen(function* () {
        const store = yield* NotificationStore;
        yield* add("removed");
        const known = yield* add("removed", false);
        const id = (yield* devicesOf(["removed"]))[0]?.id;
        const target = id === undefined ? undefined : yield* store.device(id);
        yield* id === undefined ? Effect.void : store.reached(id);
        const reached = (yield* devicesOf(["removed"]))[0]?.toldAt;
        yield* id === undefined ? Effect.void : store.removeDevice(id);
        const removed = yield* add("removed", false);
        expect([known.isThere, removed.isThere]).toEqual([true, false]);
        expect(target).toEqual({
          id,
          endpoint: "https://push.example/removed",
          p256dh: "point",
          auth: "auth",
          origin: "https://loft.example",
        });
        expect(reached).toEqual(expect.any(Number));
        expect(yield* devicesOf(["removed"])).toEqual([]);
        expect(id === undefined ? undefined : yield* store.device(id)).toBeUndefined();
      }),
    );

    it.effect("has a thread looked at once it was quiet for a moment, and later if somebody may see it", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* NotificationStore, yield* NotificationGround];
        const looked = (grace: number) => store.noticed(grace, MANY_THREADS);
        const quiet = yield* rested;
        yield* later(1000);
        const inSight = yield* rested;
        const part = yield* ground.rested({ parentId: inSight });
        yield* store.wait([inSight], 2 * HOUR);
        expect(yield* looked(HOUR / 2)).not.toContain(quiet);
        expect(yield* store.takeNotice(quiet, HOUR / 2)).toBeUndefined();
        yield* later(HOUR);
        const soon = yield* looked(HOUR / 2);
        expect(soon).toContain(quiet);
        expect([inSight, part].filter((id) => soon.includes(id))).toEqual([]);
        yield* later(HOUR);
        const all = yield* looked(HOUR / 2);
        expect(all).toEqual(expect.arrayContaining([quiet, inSight, part]));
        expect(all.indexOf(quiet)).toBeLessThan(all.indexOf(inSight));
        expect(yield* store.noticed(HOUR / 2, 1)).toHaveLength(1);
      }),
    );

    it.effect("gives each hint out once, and says how long until the next one", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* NotificationStore, yield* NotificationGround];
        yield* later(HOUR);
        yield* Effect.forEach(yield* store.noticed(0, MANY_THREADS), (id) => store.takeNotice(id, 0));
        expect(yield* store.untilNotice(HOUR)).toBeUndefined();
        const id = yield* rested;
        const wait = yield* store.untilNotice(HOUR);
        expect(wait).toBeGreaterThan(HOUR - 60_000);
        expect(wait).toBeLessThanOrEqual(HOUR);
        yield* later(2 * HOUR);
        expect(yield* store.untilNotice(HOUR)).toBe(0);
        expect(yield* store.takeNotice(id, HOUR)).toEqual({ isSeen: false });
        expect(yield* store.takeNotice(id, HOUR)).toBeUndefined();
        yield* store.putOff(id, 2 * HOUR);
        yield* later(HOUR);
        expect(yield* store.takeNotice(id, 0)).toBeUndefined();
        // Something new does not wait for that, and is not put off by it.
        yield* ground.restsAgain(id);
        yield* store.putOff(id, 2 * HOUR);
        expect(yield* store.takeNotice(id, 0)).toEqual({ isSeen: false });
      }),
    );

    it.effect("is over once somebody looks at a thread and so at its subagents, told or not", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* NotificationStore, yield* NotificationGround];
        yield* alone;
        const [seen, other, untold] = [yield* rested, yield* rested, yield* rested];
        const part = yield* ground.rested({ parentId: seen });
        yield* send(seen);
        yield* send(part);
        const left = yield* send(other);
        yield* store.wait([untold], 2 * HOUR);
        yield* store.see([seen, untold]);
        expect(yield* Effect.forEach([seen, part, other], isStanding)).toEqual([false, false, true]);
        expect(yield* claimed).toEqual([[left, 1]]);
        // It is known at once then, however long it was to wait.
        expect(yield* store.takeNotice(untold, HOUR)).toEqual({ isSeen: true });
        expect(yield* store.told(seen)).toMatchObject({ about: NEWS.about, isOver: true });
        // What comes after they have looked is new, also where the hint of before is still there.
        yield* ground.restsAgain(untold);
        yield* store.see([untold]);
        yield* ground.restsAgain(untold);
        expect(yield* store.takeNotice(untold, 0)).toEqual({ isSeen: false });
      }),
    );

    it.effect("has what was told of each thread last, and what of that holds, the newest first", () =>
      Effect.gen(function* () {
        const store = yield* NotificationStore;
        const [one, two] = [yield* rested, yield* rested];
        const nothing = yield* store.told(one);
        const first = yield* store.tell(one, NEWS, TOLD);
        yield* later(1000);
        yield* store.tell(two, NEWS, TOLD);
        yield* later(1000);
        const second = yield* store.tell(one, { ...NEWS, kind: "failed", about: "failed:2", body: "Failed" }, TOLD);
        const standing = (yield* store.standing).map(({ threadId }) => threadId);
        expect(nothing).toBeUndefined();
        expect(first).not.toBe(second);
        expect(yield* store.told(one)).toEqual({
          ...NEWS,
          threadId: one,
          id: second,
          kind: "failed",
          about: "failed:2",
          body: "Failed",
          toldAt: expect.any(Number),
          isOver: false,
          isMany: false,
        });
        expect(standing.filter((id) => id === one || id === two)).toEqual([one, two]);
      }),
    );

    it.effect("forgets what it was about once that does not hold any more, with what is on its way", () =>
      Effect.gen(function* () {
        const store = yield* NotificationStore;
        yield* alone;
        const [ended, seen] = [yield* rested, yield* rested];
        yield* send(ended);
        yield* store.see([seen]);
        yield* store.tell(seen, NEWS, { isMany: false, isSeen: true });
        yield* store.end(ended);
        yield* store.end(seen);
        expect(yield* claimed).toEqual([]);
        expect(yield* Effect.forEach([ended, seen], store.told)).toMatchObject([
          { about: "", isOver: true },
          { about: "", isOver: true },
        ]);
      }),
    );

    it.effect("keeps what is on its way of many threads for as long as one of them holds", () =>
      Effect.gen(function* () {
        const store = yield* NotificationStore;
        yield* Effect.forEach(yield* store.standing, ({ threadId }) => store.end(threadId));
        yield* alone;
        const [one, two] = [yield* rested, yield* rested];
        const many = { isMany: true, isSeen: false };
        yield* send(one, many);
        yield* send(two, many);
        yield* store.see([two]);
        const kept = (yield* store.all).sends.length;
        yield* store.see([one]);
        expect([kept, (yield* store.all).sends.length]).toEqual([1, 0]);
      }),
    );

    it.effect("counts how many other threads were told of lately, but not what nobody had to be told", () =>
      Effect.gen(function* () {
        const store = yield* NotificationStore;
        yield* later(HOUR);
        const [one, two, three, seen] = [yield* rested, yield* rested, yield* rested, yield* rested];
        yield* store.tell(one, NEWS, TOLD);
        yield* store.tell(two, NEWS, { ...TOLD, isMany: true });
        yield* store.tell(three, NEWS, TOLD);
        yield* store.tell(seen, NEWS, { isMany: false, isSeen: true });
        expect(yield* store.lately(three, HOUR / 2)).toEqual({ count: 2, many: 1 });
        // That somebody has seen it since does not make it any longer ago.
        yield* store.tell(one, NEWS, { isMany: false, isSeen: true });
        expect(yield* store.lately(three, HOUR / 2)).toEqual({ count: 2, many: 1 });
        expect(yield* store.recent(HOUR / 2)).toHaveLength(3);
        yield* later(HOUR);
        expect(yield* store.lately(three, HOUR / 2)).toEqual({ count: 0, many: 0 });
      }),
    );

    it.effect("goes to a browser once, tried again until it was taken, and gives way to what is newer", () =>
      Effect.gen(function* () {
        const store = yield* NotificationStore;
        yield* alone;
        const id = yield* rested;
        const first = yield* send(id);
        const [sending] = yield* claim;
        expect(sending).toMatchObject({ tag: id, toldId: first, tries: 1, isQuiet: false });
        expect(sending?.device.endpoint).toBe("https://push.example/alone");
        // Another server that looks now finds it taken.
        expect(yield* claimed).toEqual([]);
        yield* sending === undefined ? Effect.void : store.tryLater(sending, HOUR / 2);
        expect(yield* claimed).toEqual([]);
        const wait = yield* store.untilSending;
        expect(wait).toBeGreaterThan(HOUR / 2 - 60_000);
        expect(wait).toBeLessThanOrEqual(HOUR / 2);
        yield* later(HOUR);
        expect(yield* claimed).toEqual([[first, 2]]);
        // The server that had it is gone.
        yield* later(2 * HOUR);
        expect(yield* claimed).toEqual([[first, 3]]);
        const second = yield* send(id);
        expect(yield* claimed).toEqual([[second, 1]]);
      }),
    );

    it.effect("leaves what took the place of another one, which is done with or tried later", () =>
      Effect.gen(function* () {
        const store = yield* NotificationStore;
        yield* alone;
        const id = yield* rested;
        const replaced = Effect.fnUntraced(function* (ending: (sending: Sending) => Effect.Effect<void, unknown>) {
          yield* send(id);
          const [sending] = yield* claim;
          const newer = yield* send(id);
          yield* sending === undefined ? Effect.void : ending(sending);
          return { newer, found: yield* claimed };
        });
        for (const ending of [store.settle, (one: Sending) => store.tryLater(one, HOUR)]) {
          const { newer, found } = yield* replaced(ending);
          expect(found).toEqual([[newer, 1]]);
        }
        const last = yield* send(id);
        const [sending] = yield* claim;
        yield* sending === undefined ? Effect.void : store.settle(sending);
        expect(sending?.toldId).toBe(last);
        expect(yield* store.untilSending).toBeUndefined();
      }),
    );

    it.effect("takes on so many at once, and drops what was for a browser that is removed", () =>
      Effect.gen(function* () {
        const store = yield* NotificationStore;
        yield* alone;
        yield* add("second");
        yield* send(yield* rested);
        const some = yield* store.claim(1, HOUR);
        yield* Effect.forEach(yield* devicesOf(["alone", "second"]), ({ id }) => store.removeDevice(id));
        expect(some).toHaveLength(1);
        expect((yield* store.all).sends).toEqual([]);
      }),
    );

    /** Only this channel is on, and has nothing on its way. */
    const channelAlone = Effect.fnUntraced(function* (tells: "all" | "asks" = "all") {
      const store = yield* NotificationStore;
      yield* store.setChannel(TIDE, null);
      yield* store.setChannel(TIDE, tells);
    });
    const claimTide = Effect.flatMap(NotificationStore, (store) => store.claimForChannels([TIDE], 8, HOUR));

    it.effect("has the channels that are on, with what they tell and when they last did", () =>
      Effect.gen(function* () {
        const store = yield* NotificationStore;
        yield* channelAlone("asks");
        const before = yield* store.channels;
        yield* store.reachedByChannel(TIDE);
        yield* store.setChannel(TIDE, "all");
        expect(before).toEqual([{ id: TIDE, tells: "asks", toldAt: null }]);
        expect(yield* store.channels).toEqual([{ id: TIDE, tells: "all", toldAt: expect.any(Number) }]);
        yield* store.setChannel(TIDE, null);
        expect(yield* store.channels).toEqual([]);
      }),
    );

    it.effect("queues only selected channels without excluding browsers", () =>
      Effect.gen(function* () {
        const store = yield* NotificationStore;
        yield* alone;
        yield* channelAlone();
        const other = ChannelId.make("other");
        yield* store.setChannel(other, "all");
        const tag = yield* rested;
        const toldId = yield* store.tell(tag, NEWS, { ...TOLD, isMany: true });
        yield* store.queue({
          tag: MANY,
          toldId,
          isQuiet: true,
          kind: NEWS.kind,
          channels: [TIDE],
          individual: { threadId: tag, channels: [TIDE] },
        });
        const { sends, channelSends } = yield* store.all;
        yield* store.setChannel(other, null);
        expect(sends).toMatchObject([{ tag: MANY, isQuiet: true }]);
        expect(channelSends).toMatchObject([{ channel: TIDE, tag, isQuiet: false }]);
      }),
    );

    it.effect("tells a channel what it is to tell, and has it taken back once that is over", () =>
      Effect.gen(function* () {
        const store = yield* NotificationStore;
        yield* channelAlone();
        const id = yield* rested;
        const toldId = yield* send(id);
        const [first] = yield* claimTide;
        expect(first).toMatchObject({
          channel: TIDE,
          tag: id,
          toldId,
          mark: null,
          tries: 1,
          tells: "all",
          isOver: false,
        });
        expect(yield* claimTide).toEqual([]);
        yield* first === undefined ? Effect.void : store.settleOnChannel(first, "message 1");
        // It stands there now, and there is nothing to do for as long as it holds.
        expect(yield* claimTide).toEqual([]);
        expect(yield* store.untilChannels([TIDE])).toBeUndefined();
        yield* store.see([id]);
        expect(yield* store.untilChannels([TIDE])).toBe(0);
        // Nobody else is to do it, and that of a plugin that is not there waits.
        expect(yield* store.claimForChannels([ChannelId.make("ebb")], 8, HOUR)).toEqual([]);
        const [over] = yield* claimTide;
        expect(over).toMatchObject({ mark: "message 1", isOver: true });
        yield* over === undefined ? Effect.void : store.tryChannelLater(over, HOUR / 2);
        expect(yield* claimTide).toEqual([]);
        yield* later(HOUR);
        const [again] = yield* claimTide;
        expect(again).toMatchObject({ mark: "message 1", isOver: true, tries: 2 });
        yield* again === undefined ? Effect.void : store.settleOnChannel(again, null);
        expect((yield* store.all).channelSends).toEqual([]);
      }),
    );

    it.effect(
      "keeps what a channel finds a message by for the next one of the thread, also of one that came meanwhile",
      () =>
        Effect.gen(function* () {
          const store = yield* NotificationStore;
          yield* channelAlone();
          const id = yield* rested;
          yield* send(id);
          const [first] = yield* claimTide;
          const newer = yield* send(id);
          // The server that is at it is let finish.
          expect(yield* claimTide).toEqual([]);
          yield* first === undefined ? Effect.void : store.settleOnChannel(first, "message 1");
          expect(yield* claimTide).toMatchObject([{ toldId: newer, mark: "message 1", tries: 1, isOver: false }]);
        }),
    );

    it.effect("tells a channel nothing of what it does not tell, and forgets what was on its way once it is over", () =>
      Effect.gen(function* () {
        const store = yield* NotificationStore;
        yield* channelAlone("asks");
        const [done, asks] = [yield* rested, yield* rested];
        yield* send(done);
        const toldId = yield* store.tell(asks, { ...NEWS, kind: "asks", about: "one" }, TOLD);
        yield* store.queue({ tag: asks, toldId, isQuiet: true, kind: "asks" });
        expect((yield* store.all).channelSends).toMatchObject([{ tag: asks, isQuiet: true }]);
        yield* store.end(asks);
        expect((yield* store.all).channelSends).toEqual([]);
      }),
    );
  });
};

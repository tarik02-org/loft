import { CallId } from "@loft/domain/CallId";
import { ChannelId, MANY } from "@loft/domain/Notification";
import { PluginId } from "@loft/domain/Plugin";
import { RequestId } from "@loft/domain/Request";
import type { Request } from "@loft/domain/Request";
import type { Thread } from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import { NotTold } from "@loft/plugin/server/NotificationChannels";
import type { ToNotify } from "@loft/plugin/server/NotificationChannels";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { makeNotificationsHere } from "./support/kits/notificationsHere.ts";

// What a plugin is told for a person, beside their browsers: `docs/internals/services.md`.

const PLUGIN = PluginId.make("tide");
/** That of the pier, of several that the plugin has. */
const TIDE = ChannelId.make("tide/pier");
const asks = ({ id }: Thread): Request => ({
  id: RequestId.make("one"),
  threadId: id,
  callId: CallId.make("one"),
  ask: { _tag: "Visit", from: "tests", message: "Sign in", url: "https://example.com/" },
  answer: null,
  createdAt: 0,
});

/** A server, and a service outside with what stands there now, by the mark of each message. */
const desk = Effect.gen(function* () {
  const here = yield* makeNotificationsHere;
  const server = yield* here.start();
  const there = new Map<string, ToNotify>();
  const tries: Array<ToNotify> = [];
  let trouble: NotTold | undefined;
  const failing = Effect.suspend(() => (trouble === undefined ? Effect.void : Effect.fail(trouble)));
  yield* here.addChannel(PLUGIN, {
    name: "pier",
    title: "Tide board",
    isReady: Effect.succeed(true),
    tell: Effect.fnUntraced(function* (one) {
      tries.push(one);
      yield* failing;
      const mark = one.before ?? `message ${there.size + 1}`;
      there.set(mark, one);
      return mark;
    }),
    takeBack: (mark) =>
      Effect.andThen(
        failing,
        Effect.sync(() => {
          there.delete(mark);
        }),
      ),
  });
  const has = (count: number) =>
    Effect.sync(() => [...there].map(([mark, { title, body }]) => [mark, title, body])).pipe(
      here.passing("2 seconds"),
      waitUntil(`${count} there`, (all) => all.length === count),
    );
  return {
    here,
    server,
    there,
    tries,
    has,
    fails: (error: NotTold | undefined) =>
      Effect.sync(() => {
        trouble = error;
      }),
  };
});

it.effect("is off until a person turns it on, and then told what a browser is, with the way to it", () =>
  Effect.gen(function* () {
    const { here, server, there, has } = yield* desk;
    yield* here.thread("Before");
    yield* here.later("1 minute");
    expect(there.size).toBe(0);
    expect(yield* server.channels).toEqual([
      { id: TIDE, of: PLUGIN, title: "Tide board", isReady: true, tells: null, toldAt: null },
    ]);
    yield* server.setChannel(TIDE, "all");
    const { id } = yield* here.thread("The cellar");
    yield* has(1);
    expect([...there.values()]).toEqual([
      {
        threadId: id,
        kind: "done",
        title: "The cellar",
        body: "Finished",
        url: `https://loft.example/threads/${id}`,
        isQuiet: false,
        before: undefined,
      },
    ]);
    expect(yield* server.channels).toMatchObject([{ tells: "all", toldAt: expect.any(Number) }]);
  }),
);

it.effect("is on once a person has set it up, if it is for nothing else, and keeps what they have chosen", () =>
  Effect.gen(function* () {
    const { here, server, has } = yield* desk;
    yield* here.turnOnChannel(PLUGIN, "pier");
    expect(yield* server.channels).toMatchObject([{ id: TIDE, tells: "all" }]);
    yield* here.thread("The cellar");
    yield* has(1);
    yield* server.setChannel(TIDE, "asks");
    yield* here.turnOnChannel(PLUGIN, "pier");
    expect(yield* server.channels).toMatchObject([{ id: TIDE, tells: "asks" }]);
  }),
);

it.effect("has one message for each thread, which is taken back once somebody has seen it", () =>
  Effect.gen(function* () {
    const { here, server, has } = yield* desk;
    yield* server.setChannel(TIDE, "all");
    const thread = yield* here.thread("The cellar", { state: "failed" });
    expect(yield* has(1)).toEqual([["message 1", "The cellar", "Failed"]]);
    yield* here.later("1 minute");
    yield* here.goesOn(thread, 5);
    yield* here.becomes(thread, { state: "idle" });
    yield* here.later("5 seconds");
    expect(yield* has(1)).toEqual([["message 1", "The cellar", "Finished"]]);
    yield* server.seen([thread.id]);
    yield* has(0);
  }),
);

it.effect("tells only what waits for the person where they want no more, and takes that back once it is answered", () =>
  Effect.gen(function* () {
    const { here, server, has } = yield* desk;
    yield* server.setChannel(TIDE, "asks");
    yield* here.thread("Done");
    const thread = yield* here.thread("The cellar", { state: "running" });
    yield* here.becomes(thread, { requests: [asks(thread)] });
    expect(yield* has(1)).toEqual([["message 1", "The cellar", "Asks you to open a page"]]);
    yield* here.becomes(thread, { requests: [], state: "idle" });
    yield* has(0);
  }),
);

it.effect("tries again what was not taken, but not what never will be, and holds up no browser", () =>
  Effect.gen(function* () {
    const { here, server, tries, has, fails } = yield* desk;
    yield* here.add(server, "phone");
    yield* server.setChannel(TIDE, "all");
    yield* fails(new NotTold({ detail: "It is away", isFinal: false }));
    yield* here.thread("The cellar");
    yield* here.arrived(1);
    yield* here.later("10 seconds");
    expect(tries.length).toBeGreaterThan(1);
    yield* fails(undefined);
    yield* has(1);

    const count = tries.length;
    yield* fails(new NotTold({ detail: "There is no such topic", isFinal: true }));
    yield* here.thread("The attic");
    yield* here.later("2 minutes");
    expect(tries).toHaveLength(count + 1);
  }),
);

it.effect("sends something at once to see that it works, or says why it does not", () =>
  Effect.gen(function* () {
    const { server, there, fails } = yield* desk;
    yield* server.tryChannel(TIDE);
    expect([...there.values()]).toMatchObject([{ body: "Notifications work here", url: "https://loft.example" }]);
    yield* fails(new NotTold({ detail: "It is away", isFinal: false }));
    expect(yield* Effect.flip(server.tryChannel(TIDE))).toMatchObject({ detail: "It is away" });
    expect(yield* Effect.flip(server.tryChannel(ChannelId.make("tide")))).toMatchObject({ _tag: "NotFound" });
  }),
);

it.effect("checks the channel choice again before retrying", () =>
  Effect.gen(function* () {
    const { here, server, tries, fails } = yield* desk;
    yield* server.setChannel(TIDE, "all");
    yield* fails(new NotTold({ detail: "It is away", isFinal: false }));
    yield* here.thread("The cellar");
    yield* here.later("5 seconds");
    expect(tries).toHaveLength(1);

    yield* fails(undefined);
    yield* here.set({ notificationChannels: [] });
    yield* here.later("1 minute");
    expect(tries).toHaveLength(1);
  }),
);

it.effect("uses the choice for Everywhere for news without a thread, not for manual tests", () =>
  Effect.gen(function* () {
    const { here, server, tries } = yield* desk;
    yield* server.setChannel(TIDE, "all");
    yield* here.set({ notificationChannels: [ChannelId.make("another")] });
    yield* server.tell({ id: "one", tag: "room", title: "Disk", body: "Almost full", path: "/" });
    yield* server.tryChannel(TIDE);
    expect(tries).toMatchObject([{ body: "Notifications work here" }]);
  }),
);

it.effect("does not count threads from other projects where the channel is off", () =>
  Effect.gen(function* () {
    const { here, server, has, tries } = yield* desk;
    yield* server.setChannel(TIDE, "all");
    const privateProject = { notificationChannels: [] };
    const excluded = [];
    for (let i = 0; i < 9; i++) {
      excluded.push((yield* here.thread(`Private ${i}`, { projectSettings: privateProject })).id);
    }
    yield* here.later("5 seconds");
    yield* server.seen(excluded);
    const thread = yield* here.thread("The cellar", { projectSettings: { notificationChannels: [TIDE] } });
    expect(yield* has(1)).toEqual([["message 1", "The cellar", "Finished"]]);
    expect(tries[0]?.isQuiet).toBe(false);
    yield* server.seen([thread.id]);
    yield* has(0);
  }),
);

it.effect("reads the recent threads once to group news for three different channels", () =>
  Effect.gen(function* () {
    const here = yield* makeNotificationsHere;
    yield* here.start();
    const [one, two, three] = [TIDE, ChannelId.make("two"), ChannelId.make("three")];
    for (let index = 0; index < 20; index++) {
      yield* here.thread(`Earlier ${index}`, {
        projectSettings: { notificationChannels: index < 8 ? [one, two] : [two] },
      });
    }
    yield* here.later("10 seconds");
    for (const id of [one, two, three]) {
      yield* here.store.setChannel(id, "all");
    }
    const before = { ...here.reads };
    const last = yield* here.thread("Now");
    yield* here.later("10 seconds");
    const { channelSends } = yield* here.store.all;
    expect(new Map(channelSends.map(({ channel, tag }) => [channel, tag]))).toEqual(
      new Map([
        [one, MANY],
        [two, MANY],
        [three, last.id],
      ]),
    );
    expect({ lists: here.reads.lists - before.lists, settings: here.reads.settings - before.settings }).toEqual({
      lists: 1,
      settings: 21,
    });
  }),
);

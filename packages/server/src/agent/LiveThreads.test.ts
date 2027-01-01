import { PluginId } from "@loft/domain/Plugin";
import { CallId } from "@loft/domain/CallId";
import { ThreadId } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";

import { KnownSecrets } from "../secrets/KnownSecrets.ts";
import { ThreadEvents } from "../threads/ThreadEvents.ts";
import { GoingCalls } from "./GoingCalls.ts";
import { GoingCallsLive } from "./GoingCallsLive.ts";
import { makeHeldCall } from "./heldCall.ts";
import { NOTHING_LIVE } from "./LiveThreads.ts";
import { makeLiveThreads } from "./LiveThreadsLive.ts";

const ID = ThreadId.make("one");

const make = Effect.gen(function* () {
  let last: Thread.Live = NOTHING_LIVE;
  const events = Layer.mock(ThreadEvents, {
    publish: (signal) =>
      Effect.sync(() => {
        last = signal._tag === "Live" ? signal.live : last;
      }),
  });
  const context = yield* Layer.build(Layer.merge(events, GoingCallsLive));
  const live = yield* makeLiveThreads().pipe(Effect.provideContext(context));
  const over = yield* Deferred.make<void>();
  /** Goes on until `over` is done. */
  const begin = (why: "message" | "asked") =>
    Effect.forkChild(Deferred.await(over).pipe(live.summingUp(ID, why)), { startImmediately: true });
  return {
    live,
    going: Context.get(context, GoingCalls),
    over,
    begin,
    since: () => last.summingUpSince,
    retry: () => last.retry,
    starting: () => last.startingSince,
    tools: () => last.tools,
  };
});

it.effect("tells since when a thread is summed up before a message, whatever its session tells meanwhile", () =>
  Effect.gen(function* () {
    const { live, over, begin, since } = yield* make;
    yield* live.works(ID, true);
    yield* TestClock.setTime(1000);
    const summing = yield* begin("message");
    expect(since()).toBe(1000);
    yield* TestClock.setTime(5000);
    yield* live.told(ID, NOTHING_LIVE);
    yield* live.told(ID, { ...NOTHING_LIVE, isSummingUp: true });
    expect(since()).toBe(1000);
    yield* live.told(ID, NOTHING_LIVE);
    yield* Deferred.succeed(over, undefined);
    yield* Fiber.join(summing);
    expect(since()).toBeUndefined();
  }),
);

it.effect("tells of a summary that was only asked for while the agent rests, and not while it works on", () =>
  Effect.gen(function* () {
    const { live, over, begin, since } = yield* make;
    yield* live.works(ID, true);
    yield* TestClock.setTime(1000);
    const summing = yield* begin("asked");
    expect(since()).toBeUndefined();
    yield* TestClock.setTime(2000);
    yield* live.works(ID, false);
    expect(since()).toBe(2000);
    yield* live.works(ID, true);
    expect(since()).toBeUndefined();
    yield* live.works(ID, false);
    yield* Deferred.succeed(over, undefined);
    yield* Fiber.join(summing);
    expect(since()).toBeUndefined();
  }),
);

it.effect("tells that the agent waits for a summary for as long as its engine says so, and not of one at rest", () =>
  Effect.gen(function* () {
    const { live, since } = yield* make;
    yield* live.works(ID, true);
    yield* TestClock.setTime(1000);
    yield* live.told(ID, { ...NOTHING_LIVE, isSummingUp: true });
    yield* TestClock.setTime(3000);
    yield* live.told(ID, { ...NOTHING_LIVE, isSummingUp: true });
    expect(since()).toBe(1000);
    yield* live.told(ID, NOTHING_LIVE);
    expect(since()).toBeUndefined();
    yield* live.told(ID, { ...NOTHING_LIVE, isSummingUp: true });
    expect(since()).toBe(3000);
    // As where its engine broke in the middle.
    yield* live.works(ID, false);
    expect(since()).toBeUndefined();
  }),
);

it.effect("tells since when an agent starts, once that takes longer than a moment, and not of one that has begun", () =>
  Effect.gen(function* () {
    const { live, starting } = yield* make;
    const starts = { ...NOTHING_LIVE, isStarting: true } as const;
    yield* live.works(ID, true);
    yield* TestClock.setTime(1000);
    yield* live.told(ID, starts);
    expect(starting()).toBeUndefined();
    // Nothing else happens meanwhile.
    yield* TestClock.setTime(4000);
    expect(starting()).toBe(1000);
    yield* live.told(ID, NOTHING_LIVE);
    expect(starting()).toBeUndefined();
    yield* live.told(ID, starts);
    yield* TestClock.setTime(9000);
    expect(starting()).toBe(4000);
    // As where its engine broke in the middle.
    yield* live.works(ID, false);
    expect(starting()).toBeUndefined();
  }),
);

it.effect("shows what is silent for long, but not where its agent has said that it is meant to be", () =>
  Effect.gen(function* () {
    const { live, going, tools } = yield* make;
    const call = makeHeldCall({
      callId: CallId.make("a"),
      name: "bash",
      input: {},
      isLeavable: true,
      since: 0,
      calls: () => [],
    });
    const silence = { callId: call.callId, command: "serve", since: 1000, printed: "", isInteractive: false };
    call.silences.set(call.callId, silence);
    going.add(ID, call);
    const shown = Effect.map(live.show(ID), () => tools().map((tool) => tool.silence));
    const before = yield* shown;
    call.isMuted = true;
    const muted = yield* shown;
    call.silences.set(call.callId, { ...silence, isInteractive: true });
    const asks = yield* shown;
    expect([before, muted, asks]).toEqual([
      [{ since: 1000, isInteractive: false }],
      [undefined],
      [{ since: 1000, isInteractive: true }],
    ]);
  }),
);

it.effect("shows the link of the running call, not that of the last call of the same tool", () =>
  Effect.gen(function* () {
    const { live, going, tools } = yield* make;
    const name = "notes__read";
    const callId = CallId.make("one");
    const call = makeHeldCall({ callId, name, input: {}, isLeavable: false, since: 0, calls: () => [] });
    going.runs(ID, call);
    const tool = { name, callId, output: "", calls: [] };
    yield* live.told(ID, { partial: null, tools: [tool, { ...tool, callId: CallId.make("two") }] });
    call.callLink = { plugin: PluginId.make("notes"), kind: "note", id: "3" };
    yield* live.show(ID);
    expect(tools().map((one) => one.callLink)).toEqual([call.callLink, undefined]);
  }),
);

it.effect("shows the command's colors live without revealing a known secret split by them", () =>
  Effect.gen(function* () {
    const secrets = yield* KnownSecrets;
    secrets.know("test", [Redacted.make("tide-word")]);
    const { live, going, tools } = yield* make;
    const name = "bash";
    const callId = CallId.make("one");
    const call = makeHeldCall({ callId, name, input: {}, isLeavable: true, since: 0, calls: () => [] });
    call.output = "tide-word";
    call.printedInAll = call.output.length;
    call.colors = () => ({ sgr: [[5, "31"]] });
    going.runs(ID, call);
    yield* live.told(ID, { partial: null, tools: [{ name, callId, output: "", calls: [] }] });
    secrets.know("test", []);
    expect(tools()).toMatchObject([{ output: "*********", sgr: [[5, "31"]] }]);
  }),
);

it.effect("skips only the current wait, even if a click arrives twice or after its timer", () =>
  Effect.gen(function* () {
    const { live, retry } = yield* make;
    const first = yield* Effect.forkChild(live.waitToRetry(ID, 1000), { startImmediately: true });
    const one = yield* Effect.fromNullishOr(retry());
    expect(one.until).toBe(1000);
    yield* TestClock.adjust(999);
    yield* live.retryNow(ID, one.id);
    yield* TestClock.adjust(0);
    expect(first.pollUnsafe()).toBeDefined();
    expect(retry()).toBeUndefined();
    const second = yield* Effect.forkChild(live.waitToRetry(ID, 2000), { startImmediately: true });
    yield* live.retryNow(ID, one.id);
    yield* live.told(ID, NOTHING_LIVE);
    yield* TestClock.adjust(1999);
    const two = yield* Effect.fromNullishOr(retry());
    expect(two.until).toBe(2999);
    yield* TestClock.adjust(1);
    expect(second.pollUnsafe()).toBeDefined();
    yield* live.retryNow(ID, two.id);
    expect(retry()).toBeUndefined();
  }),
);

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { CallId } from "@loft/domain/CallId";
import { ThreadId } from "@loft/domain/Thread";
import type { OutcomeItem, ScriptCall, ToolResultItem } from "@loft/domain/Thread";
import { LeaseLost } from "@loft/engine/Engine";
import * as Tool from "@loft/engine/Tool";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import { GoingCalls } from "../../../src/agent/GoingCalls.ts";
import { GoingCallsLive } from "../../../src/agent/GoingCallsLive.ts";
import { makeLeftCalls } from "../../../src/agent/LeftCallsLive.ts";
import { LeftCallStore } from "../../../src/agent/LeftCallStore.ts";
import { leftCallStoreTest } from "../../../src/agent/LeftCallStoreTest.ts";
import { TurnSlots } from "../../../src/agent/TurnSlots.ts";
import { History } from "../../../src/history/History.ts";
import { StoppingLive } from "../../../src/site/Stopping.ts";
import { Threads } from "../../../src/threads/Threads.ts";

export const callOf = (
  tool: Tool.Tool,
  callId: string,
  more: { readonly inScript?: boolean; readonly input?: object } = {},
) =>
  Effect.exit(
    tool.run(more.input ?? {}, {
      callId: CallId.make(callId),
      inScript: more.inScript ?? false,
      output: () => {},
      resumes: () => false,
    }),
  );
export const begin = (tool: Tool.Tool, callId: string, more?: Parameters<typeof callOf>[2]) =>
  Effect.forkChild(callOf(tool, callId, more), { startImmediately: true });

/**
 * One thread whose agent's calls are held, on a server that may end and be followed by another one, without an engine: a
 * test calls the tools and says what the engine tells. What is written down and what is sent outlive a server.
 */
export const makeBenchHere = Effect.gen(function* () {
  const threadId = ThreadId.make("a-thread");
  const store = Context.get(yield* Layer.build(leftCallStoreTest(new Set([threadId]))), LeftCallStore);
  /** The calls that the thread shows, and when each was made. */
  const shown = new Map<string, number>();
  const inbox = new Map<string, Omit<OutcomeItem, "_tag">>();
  const woken: Array<ThreadId> = [];
  /** What the calls of the test have done. */
  const ran: Array<string> = [];

  const around = Layer.mergeAll(
    WithoutDatabase,
    NodeCrypto.layer,
    Layer.succeed(LeftCallStore, store),
    Layer.mock(TurnSlots, { during: () => (call) => call }),
    Layer.mock(History, {
      callAt: (_id, callId) => Effect.sync(() => (shown.has(callId) ? 1 : undefined)),
      calledAt: (_id, callId) => Effect.sync(() => shown.get(callId)),
    }),
    Layer.mock(Threads, {
      untoldOf: () => Effect.succeed([]),
      enqueue: (_id, message) =>
        Effect.sync(() => {
          if (message.source !== "call" || inbox.has(message.key ?? "")) {
            return false;
          }
          inbox.set(message.key ?? "", message.outcome);
          return true;
        }),
    }),
  );

  /** A server with one session of the thread. `begun` are calls that an earlier one may have begun. */
  const server = Effect.fnUntraced(function* ({
    begun = [],
    calls = [],
    completed = Effect.succeed,
  }: {
    readonly begun?: ReadonlyArray<string>;
    readonly calls?: ReadonlyArray<ScriptCall>;
    readonly completed?: (result: ToolResultItem) => Effect.Effect<ToolResultItem>;
  } = {}) {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const lost = yield* Deferred.make<never, LeaseLost>();
    let isLost = false;
    const context = yield* Layer.buildWithScope(
      Layer.provideMerge(GoingCallsLive, Layer.merge(around, StoppingLive)),
      scope,
    );
    const going = Context.get(context, GoingCalls);
    const left = yield* makeLeftCalls({
      wake: (id) => Effect.sync(() => void woken.push(id)),
      show: () => Effect.void,
    }).pipe(Effect.provideContext(context), Scope.provide(scope));
    const bench = yield* left
      .makeBench({
        threadId,
        guard: Effect.suspend(() => (isLost ? Effect.fail(new LeaseLost({ threadId })) : Effect.void)),
        lost: Deferred.await(lost),
        completed,
        callsOf: () => calls,
        printed: () => {},
      })
      .pipe(Scope.provide(scope));
    /** Lets the calls of tools with `isSlow` end. */
    const go = yield* Deferred.make<void>();
    const held = (
      name: string,
      run: Tool.Tool["run"],
      { leavable = true, resumable = true, inBackground = false } = {},
    ) =>
      bench.hold(
        Tool.make({
          name,
          description: name,
          input: Schema.Struct({}),
          leavable,
          resumable,
          inBackground: () => inBackground,
          run,
        }),
        () => new Set(begun.map((id) => CallId.make(id))),
      );
    return {
      left,
      bench,
      go: Deferred.succeed(go, undefined),
      held,
      /** Goes on until `go`, and has printed something by then. */
      slow: held("slow", (_input, { callId, output }) =>
        Effect.sync(() => {
          ran.push(callId);
          output("so far\n");
        }).pipe(Effect.andThen(Deferred.await(go)), Effect.as("done")),
      ),
      quick: held(
        "quick",
        (_input, { callId }) =>
          Effect.as(
            Effect.sync(() => void ran.push(callId)),
            "done",
          ),
        {
          leavable: false,
        },
      ),
      goesOn: () => going.hasSome(threadId),
      isAwaited: () => going.isAwaited(threadId),
      /** Another server has the thread from now on. */
      lose: Effect.suspend(() => {
        isLost = true;
        return Deferred.fail(lost, new LeaseLost({ threadId }));
      }),
      end: Scope.close(scope, Exit.void),
    };
  });

  return {
    threadId,
    store,
    server,
    woken,
    ran,
    inbox,
    /** The thread shows this call from now on, as made just now or so long ago. */
    show: (callId: string, ago = 0) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        shown.set(callId, now - ago);
      }),
    /** Another version of the thread is shown, without it. */
    hide: (callId: string) => Effect.sync(() => void shown.delete(callId)),
    sent: () => [...inbox.values()],
  };
});

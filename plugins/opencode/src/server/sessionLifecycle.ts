import { throughOutages } from "@loft/database/statements";
import type { EngineEvent } from "@loft/engine/Engine";
import type { Ask } from "@loft/plugin/server/HarnessCalls";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";

import { Unreached } from "./HostServers.ts";
import type { KeptMessage } from "./SessionRows.ts";
import { isAway, isGone } from "./api.ts";
import type { ApiFailed } from "./api.ts";
import type { Run } from "./run.ts";
import type { SyncHandlers } from "./sessionSync.ts";
import { AWAY, LONGEST_AWAY, SOON, TIME_TO_STOP, failedBy } from "./sessionTypes.ts";
import type { SessionContext } from "./sessionTypes.ts";

export const makeSessionLifecycle = (
  { state, native, rows, sink, scope, clock, openRun, listed, tell, later, show, breakWith }: SessionContext,
  sync: SyncHandlers,
) => {
  const start = Effect.gen(function* () {
    if (state.harness === undefined) {
      return yield* new Unreached({ reason: "The account is gone. Choose another model." });
    }

    const run = yield* openRun({
      harness: state.harness,
      session: native,
      listed,
      call: (request, name, input) =>
        Effect.suspend(() => {
          const ask: Ask = { request, name, input, answer: Deferred.makeUnsafe() };
          tell({ _tag: "Asked", ask });
          return Effect.onInterrupt(Deferred.await(ask.answer), () =>
            Effect.sync(() => {
              Deferred.doneUnsafe(ask.answer, Effect.interrupt);
              tell({ _tag: "Dropped", ask });
            }),
          );
        }),
      happened: (event) => {
        tell({ _tag: "Happened", event });
      },
    });

    if (state.there !== undefined) {
      yield* run.follow(state.there);
    }

    return run;
  }).pipe(Scope.provide(scope));

  /** The connection may be cut while the agent works, and it goes on there. If it rests, nothing is worth a wait. */
  const refused = Effect.fnUntraced(function* (run: Run, error: ApiFailed) {
    const now = clock.currentTimeMillisUnsafe();
    state.awaySince ??= now;

    if (isGone(error)) {
      yield* rows.forget;
    } else if (state.isAtWork && isAway(error) && now - state.awaySince < LONGEST_AWAY) {
      return yield* later({ _tag: "Look" }, AWAY);
    } else if (!isAway(error) && state.waiting.length > 0) {
      const reason = error.cause instanceof Error ? error.cause.message : "It did not say why.";
      return yield* sync.failAll({ _tag: "Ended", state: "failed", reason: `OpenCode did not take it. ${reason}` });
    }

    yield* run.lose;
    return yield* breakWith(error.operation, error);
  });

  const troubled = (run: Run, why: ApiFailed | Unreached) =>
    why._tag === "ApiFailed" ? refused(run, why) : sync.failAll(failedBy(why));

  const look = Effect.gen(function* () {
    if (state.program._tag === "Running") {
      const run = state.program;
      yield* Effect.gen(function* () {
        yield* sync.give(run);
        if (state.isOurs) {
          yield* sync.read(run);
        }
        state.awaySince = undefined;
      }).pipe(Effect.catchTag("ApiFailed", (why) => refused(run, why)));

      yield* sync.rest;
      if (!state.isAtWork && state.sent.size > 0 && !state.isToWake) {
        state.isToWake = true;
        yield* later({ _tag: "Wake" }, SOON);
      }
    } else if (state.program._tag === "None" && state.settings !== undefined && state.waiting.length > 0) {
      state.toldOf = state.offered;
      const fiber = yield* start.pipe(
        Effect.map((run) => {
          tell({ _tag: "Started", run });
        }),
        Effect.catchTag("Unreached", (why) =>
          Effect.sync(() => {
            tell({ _tag: "Unreached", why });
          }),
        ),
        Effect.tapCause((cause) => breakWith("start", cause)),
        // BOUNDARY: breakWith reports the entire startup fiber failure to the session before this fork ends.
        Effect.ignoreCause,
        Effect.forkIn(scope),
      );
      state.program = { _tag: "Starting", fiber };
      show();
    }
  });

  const giveBack = Effect.fnUntraced(function* (given: ReadonlyArray<string>) {
    if (given.length > 0) {
      yield* sink.record(given.map((messageId): EngineEvent => ({ _tag: "GivenBack", messageId })));
      yield* throughOutages(rows.giveBack(given));
    }
  });

  const stop = Effect.gen(function* () {
    const mine = state.waiting.map((message) => message.id);
    state.waiting = [];
    yield* giveBack(mine);

    if (state.preparing !== undefined) {
      yield* Fiber.interrupt(state.preparing);
      state.preparing = undefined;
    }
    show();

    if (state.program._tag === "Starting") {
      yield* Fiber.interrupt(state.program.fiber);
      state.program = { _tag: "None" };
    }
    if (state.program._tag !== "Running" || state.there === undefined || (!state.isAtWork && state.sent.size === 0)) {
      return yield* sync.rest;
    }

    state.isStopping = true;
    for (const one of state.sent.keys()) {
      // One that the agent has read meanwhile is told of with the rest.
      if (Exit.isSuccess(yield* Effect.exit(state.program.server.api.takeBack(state.there, one)))) {
        state.sent.delete(one);
        yield* giveBack([state.messageIds.get(one) ?? one]);
      }
    }

    yield* sync.interrupt(state.program);
    yield* later({ _tag: "StopLate" }, TIME_TO_STOP);
    return yield* look;
  });

  /**
   * A message that comes in the moment in which a turn ends stays in OpenCode's inbox, and nobody begins with it. Given
   * once more it changes nothing, but taken back before that it does.
   */
  const wake = Effect.gen(function* () {
    if (state.program._tag !== "Running" || state.there === undefined || state.isAtWork) {
      return;
    }

    const { api } = state.program.server;
    const session = state.there;
    const isResting = yield* api.active.pipe(
      Effect.map((all) => !all.has(session)),
      Effect.orElseSucceed(() => false),
    );

    const back: Array<KeptMessage> = [];
    for (const [name, message] of isResting ? state.sent : []) {
      if (Exit.isSuccess(yield* Effect.exit(api.takeBack(session, name)))) {
        state.sent.delete(name);
        back.push(message);
      }
    }

    state.waiting = [...back, ...state.waiting];
    yield* look;
  });

  return { start, troubled, look, stop, wake };
};

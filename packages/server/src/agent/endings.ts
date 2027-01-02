import { ask } from "@loft/database/Store";
import type * as Thread from "@loft/domain/Thread";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

import { Requests } from "../access/Requests.ts";
import { beginsTurn, pending, ThreadInbox } from "../history/ThreadInbox.ts";
import { Threads } from "../threads/Threads.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { Terminals } from "../terminals/Terminals.ts";
import { AgentSessions } from "./AgentSessions.ts";
import { LeftCalls } from "./LeftCalls.ts";
import { makeLeftStops } from "./leftStops.ts";
import { TurnSlots } from "./TurnSlots.ts";
import type { ThreadRuns } from "./threadRuns.ts";

/** Waits for runs to end that were stopped, and not for ever. */
export const untilOver = (isBusy: Effect.Effect<boolean>) =>
  isBusy.pipe(
    Effect.repeat({ while: (busy) => busy, schedule: Schedule.spaced(Duration.millis(50)) }),
    Effect.timeoutOption(Duration.seconds(10)),
  );

/** Ends what the agent of a thread does on this server: more of it with each. */
export const makeEndings = Effect.fn("makeEndings")(function* ({ isRunning }: Pick<ThreadRuns, "isRunning">) {
  const terminals = yield* Terminals;
  const sessions = yield* AgentSessions;
  const leftCalls = yield* LeftCalls;
  const leftStops = yield* makeLeftStops();
  const inbox = yield* ThreadInbox;
  const threads = yield* Threads;
  const threadStore = yield* ThreadStore;
  const requests = yield* Requests;
  const slots = yield* TurnSlots;
  const scope = yield* Effect.scope;

  /** Ends its wait for its provider or for its turn. Answers whether its agent had nothing of it yet. */
  const endWaits = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    const hadLimit = yield* threads.cancelFailover(id);
    return (yield* slots.leave(id)) || hadLimit;
  });

  /** Those of calls that nobody has taken up yet, as after a restart: no agent and no call ends them any more. */
  const endCommands = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    const running = (yield* terminals.commands({ id })).filter(({ state }) => state === "running");
    yield* Effect.forEach(
      running,
      (terminal) =>
        // Its environment may take long to answer, which nobody who stops an agent waits for.
        Effect.ignore(terminals.close(terminal.id), { log: "Info", message: "A command was not ended" }).pipe(
          Effect.forkIn(scope),
        ),
      { discard: true },
    );
  });
  const endCalls = (id: Thread.ThreadId) =>
    leftCalls
      .endAll(id, { _tag: "Later" })
      .pipe(Effect.andThen(endCommands(id)), Effect.andThen(requests.dropLeft(id)), Effect.asVoid);

  const rest = Effect.fn("AgentRunner.rest")(function* (id: Thread.ThreadId) {
    // Again each time: with an engine that takes one message after another, each that waits begins a turn.
    yield* untilOver(
      Effect.andThen(
        Effect.andThen(endWaits(id), sessions.stop(id)),
        Effect.sync(() => isRunning(id)),
      ),
    );
  });

  const stopAgent = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    // Before anybody is told: a session may be open that is only just to get them, and would have nothing to stop yet.
    const waiting = (yield* pending(inbox, id)).filter(beginsTurn);
    yield* Effect.forEach(waiting, (message) => ask(inbox.giveBack(id, message.id)), { discard: true });
    // Written down first too, for a session that is opened just now.
    const unfinished = !(yield* endWaits(id)) && (yield* ask(threadStore.workOf(id))).isUnfinished;
    const order = unfinished ? yield* leftStops.leave(id) : undefined;
    if ((yield* sessions.stop(id)) && order !== undefined) {
      yield* leftStops.acknowledge(id, [order]);
    }
  });

  return {
    /** The agent has done nothing more by then, though its run may still end. */
    stop: (id: Thread.ThreadId): Effect.Effect<void> => Effect.andThen(stopAgent(id), endCalls(id)),
    /** Returns once no run goes on. Calls beside it do. */
    rest,
    giveUp: Effect.fn("AgentRunner.giveUp")(function* (id: Thread.ThreadId) {
      yield* rest(id);
      yield* endCalls(id);
    }),
  };
});

import { ask } from "@loft/database/Store";
import type * as Thread from "@loft/domain/Thread";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as RcMap from "effect/RcMap";
import * as Schedule from "effect/Schedule";

import { engineOf } from "../engines/engineOf.ts";
import { Engines } from "../engines/Engines.ts";
import { History } from "../history/History.ts";
import { ThreadInbox } from "../history/ThreadInbox.ts";
import type { Projects } from "../projects/Projects.ts";
import { Harnesses } from "../providers/Harnesses.ts";
import { Threads } from "../threads/Threads.ts";
import { AgentSessions, CannotClose, CannotPause } from "./AgentSessions.ts";
import type { AgentSession } from "./AgentSessions.ts";
import { GoingCalls } from "./GoingCalls.ts";
import { makeKeptLeases } from "./keptLeases.ts";
import { makeLastSessions } from "./lastSessions.ts";
import { makeOpenBenches } from "./openBenches.ts";
import { makeOpenSession } from "./openSession.ts";
import { makePlanning } from "./planning.ts";
import { makeRecording } from "./recording.ts";
import { makeSessionGates, pauseSession } from "./sessionGates.ts";
import { makeStopCounts } from "./stopCounts.ts";
import { makeThreadBenches } from "./threadBench.ts";

export const makeAgentSessions = Effect.fn("makeAgentSessions")(function* () {
  const threads = yield* Threads;
  const inbox = yield* ThreadInbox;
  const engines = yield* Engines;
  const history = yield* History;
  const going = yield* GoingCalls;
  const harnesses = yield* Harnesses;
  const services = yield* Effect.context<Engines | Projects>();
  const recording = yield* makeRecording();
  const lastSessions = makeLastSessions();
  const { plan, stopOf } = yield* makePlanning();
  // Made before the sessions, and so closed after them: an engine has let go of its calls by then.
  const leases = yield* makeKeptLeases();
  const gates = yield* makeSessionGates();
  const openBench = yield* makeThreadBenches({ recording, leaseOf: leases.of });
  const openBenches = makeOpenBenches();
  const openSession = yield* makeOpenSession({ openBench, openBenches, recording, lastSessions, plan });
  const scope = yield* Effect.scope;

  /** Of those that are open, the last call of their model. */
  const lastCalls = new Map<Thread.ThreadId, AgentSession["lastCall"]>();
  // A thread's session stays open a while after its last run, so the next message starts at once.
  const sessions = yield* RcMap.make({
    lookup: Effect.fnUntraced(function* (id: Thread.ThreadId) {
      const session = yield* openSession(id).pipe(
        // Else it is kept as a session is, with the lease that it has asked for, and nobody gets past it for minutes.
        Effect.tapCause((cause) => Effect.forkIn(retire(id, Cause.squash(cause)), scope)),
      );
      const { lastCall } = session;
      lastCalls.set(id, lastCall);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          if (lastCalls.get(id) === lastCall) {
            lastCalls.delete(id);
          }
        }),
      );
      // Even at rest the session must close on loss. Closing from inside its own scope would wait for this watcher.
      yield* Deferred.await(session.lease.gone).pipe(
        Effect.catchTag("LeaseLost", () => Effect.forkIn(retire(id, session), scope)),
        Effect.forkScoped,
      );
      return session;
    }),
    idleTimeToLive: Duration.minutes(5),
  });

  /** Takes away the session that is there, or why there is none, unless another one has taken its place. */
  function retire(id: Thread.ThreadId, previous: unknown): Effect.Effect<void> {
    return Effect.scoped(
      Effect.gen(function* () {
        const current = yield* Effect.exit(RcMap.getOption(sessions, id));
        const found = Exit.isSuccess(current) ? Option.getOrUndefined(current.value) : Cause.squash(current.cause);
        if (found === previous) {
          yield* RcMap.invalidate(sessions, id);
        }
      }),
    );
  }

  // And for as long as the provider keeps the conversation: another session could begin with something else, and all of it
  // would be read anew.
  yield* Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    for (const [id, lastCall] of lastCalls) {
      if ((lastCall()?.keptUntil ?? 0) > now) {
        yield* RcMap.touch(sessions, id);
      }
    }
  }).pipe(Effect.repeat(Schedule.spaced(Duration.minutes(1))), Effect.forkScoped);

  /** The session that is open is the one to go on with, unless something else was chosen since: then it comes to its end. */
  const sessionFor = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    yield* Effect.scoped(
      Effect.gen(function* () {
        const open = yield* RcMap.getOption(sessions, id).pipe(Effect.orElseSucceed(Option.none));
        if (Option.isNone(open)) {
          return;
        }
        const { engine, harness, branchId, projectId, settled } = open.value;
        const thread = yield* threads.meta(id);
        const wanted = yield* Effect.provideContext(engineOf(thread, engine.id), services);
        const running = wanted === undefined ? undefined : yield* engines.find(wanted);
        if (
          running?.engine !== engine ||
          (yield* harnesses.behind(thread.model)) !== harness ||
          (yield* history.branch(id)) !== branchId ||
          thread.projectId !== projectId
        ) {
          yield* Effect.ignore(settled);
          yield* RcMap.invalidate(sessions, id);
        }
      }),
    );
    return yield* gates.opening(id, RcMap.get(sessions, id));
  });

  const stops = yield* makeStopCounts();
  const stop = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    yield* stops.stop(id);
    const stopHandingOver = stopOf(id);
    if (stopHandingOver !== undefined) {
      // No engine has the message yet. One that comes after this is not meant.
      yield* ask(inbox.hold(id));
      yield* stopHandingOver;
      return true;
    }
    const session = yield* Effect.scoped(RcMap.getOption(sessions, id)).pipe(Effect.orElseSucceed(Option.none));
    if (Option.isSome(session)) {
      yield* Effect.ignore(session.value.stop, { log: "Warn", message: "An agent was not stopped" });
    }
    return Option.isSome(session);
  });

  const pauseOne = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    const session = yield* RcMap.getOption(sessions, id).pipe(Effect.orElseSucceed(Option.none));
    if (Option.isNone(session)) {
      return true;
    }
    return yield* pauseSession(session.value).pipe(
      Effect.tapError((error) => Effect.logWarning("An agent did not come to rest", { error })),
      Effect.isSuccess,
    );
  }, Effect.scoped);

  /** Those whose agents have come to rest for good. */
  const paused = new Set<Thread.ThreadId>();
  const close = (id: Thread.ThreadId) => Effect.andThen(lastSessions.leave(id), RcMap.invalidate(sessions, id));

  const drain = (id: Thread.ThreadId) =>
    pauseOne(id).pipe(Effect.ensuring(Effect.andThen(close(id), lastSessions.closed(id))));

  /** Lets another server have a thread at once. One with calls that go on beside its agent is for `giveCalls`. */
  const giveAway = (id: Thread.ThreadId) =>
    Effect.suspend(() => {
      paused.add(id);
      return going.hasSome(id) ? Effect.void : close(id);
    });

  const hasToEndHere = (id: Thread.ThreadId): boolean => going.of(id).some(({ holds }) => holds.size > 0);
  /** Cuts off the calls that go on beside the agent, until somebody takes them up. */
  const giveCallsOf = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    yield* openBenches.close(id);
    going.of(id).forEach(({ callId }) => {
      going.remove(id, callId);
    });
  });

  const giving = yield* FiberMap.make<Thread.ThreadId>();

  const lease = leases.of;
  const isElsewhere = leases.isElsewhere;
  const free = leases.free;

  const pause = Effect.gen(function* () {
    // One that is still being opened is among them, and what is handed over to it was paid for.
    yield* Effect.forEach(yield* RcMap.keys(sessions), (id) => Effect.andThen(pauseOne(id), giveAway(id)), {
      concurrency: "unbounded",
      discard: true,
    });
  });

  const giveCalls = Effect.gen(function* () {
    const open = new Set(yield* RcMap.keys(sessions));
    for (const id of openBenches.threads()) {
      if (open.has(id)) {
        // Its bench is for the next time: an engine lets go of its calls first.
        if (paused.has(id)) {
          yield* FiberMap.run(giving, id, close(id), { onlyIfMissing: true });
        }
      } else if (!hasToEndHere(id)) {
        yield* FiberMap.run(giving, id, giveCallsOf(id), { onlyIfMissing: true });
      }
    }
  });

  const whileClosed: AgentSessions["Service"]["whileClosed"] = Effect.fn("AgentRunner.whileClosed")((ids, change) =>
    gates.changing(
      ids,
      Effect.gen(function* () {
        if (ids.some(hasToEndHere)) {
          return yield* new CannotClose({});
        }

        // Keep the leases across the closing of the old benches, including while a step finishes.
        for (const id of ids) {
          yield* leases.of(id);
        }

        const rested = yield* Effect.forEach(ids, drain, { concurrency: "unbounded" });
        if (rested.includes(false)) {
          return yield* new CannotPause({});
        }

        for (const id of ids) {
          // A call may have gone on without the agent during its last step.
          if (hasToEndHere(id)) {
            return yield* new CannotClose({});
          }
          yield* giveCallsOf(id);
        }

        return yield* change;
      }).pipe(Effect.scoped),
    ),
  );

  const get: AgentSessions["Service"]["get"] = Effect.fn("AgentRunner.get")((id) =>
    Effect.tap(sessionFor(id), ({ engine }) => engines.working(engine.id)),
  );

  const held: AgentSessions["Service"]["held"] = Effect.fn("AgentRunner.held")((id) =>
    RcMap.getOption(sessions, id).pipe(
      Effect.map(Option.getOrUndefined),
      Effect.orElseSucceed(() => undefined),
    ),
  );

  const drop: AgentSessions["Service"]["drop"] = Effect.fn("AgentRunner.drop")((id) => RcMap.invalidate(sessions, id));

  const stopsInSessions = stops.watch;

  const takeUp: AgentSessions["Service"]["takeUp"] = Effect.fn("AgentRunner.takeUp")(function* (id) {
    const given = yield* Deferred.make<void>();
    const taken = yield* gates.opening(
      id,
      Effect.gen(function* () {
        const { calls } = yield* openBench(id);
        yield* openBenches.add(id, Effect.asVoid(Deferred.succeed(given, undefined)));
        yield* calls.takeUp;
        return calls;
      }),
    );
    yield* Effect.raceFirst(taken.settled, Deferred.await(given));
  }, Effect.scoped);

  return AgentSessions.of({
    lease,
    isElsewhere,
    free,
    pause,
    giveCalls,
    whileClosed,
    get,
    held,
    drop,
    stop,
    stops: stopsInSessions,
    takeUp,
  });
});

export const AgentSessionsLive = Layer.effect(AgentSessions, makeAgentSessions());

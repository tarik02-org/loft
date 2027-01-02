import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import type { EngineSessionId } from "@loft/domain/Engine";
import type { HandoverFrom } from "@loft/domain/Handover";
import type * as Thread from "@loft/domain/Thread";
import type { LeaseLost, OpenOptions } from "@loft/engine/Engine";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { Contexts } from "../context/Contexts.ts";
import { LOFT, MISSED, RECORDED } from "../context/part.ts";
import { History } from "../history/History.ts";
import { SessionStore } from "../history/SessionStore.ts";
import type { LastSaid, SessionKeeper } from "../history/SessionStore.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import type { Projects } from "../projects/Projects.ts";
import { Harnesses } from "../providers/Harnesses.ts";
import { engineOf } from "./engineOf.ts";
import { Engines } from "./Engines.ts";
import { EngineMissing } from "./EngineSessions.ts";
import type { EngineSessions, SessionPlan } from "./EngineSessions.ts";
import { Handovers } from "./Handovers.ts";
import type { Handed, Made, Need, Showing } from "./Handovers.ts";

type From = OpenOptions["from"];
/** What has to be handed over first. `planned` is a session that was to have it, when the server stopped. */
interface Wanting extends Need {
  readonly last: LastSaid;
  readonly planned: EngineSessionId | undefined;
}

const isThere = (last: LastSaid | undefined, { engine, harness }: SessionKeeper) =>
  last?.engine === engine && last.harness === harness;
const canFork = (last: LastSaid | undefined, keeper: SessionKeeper) =>
  last !== undefined && isThere(last, keeper) && last.native !== null && last.at !== null && last.isLost === false;

const reasonOf = (last: LastSaid | undefined, keeper: SessionKeeper): Thread.HandoverItem["because"] => {
  if (typeof last?.engine === "string" && !isThere(last, keeper)) {
    return "engine";
  }
  // Without its name there, Loft had it forgotten, and nothing went wrong.
  return last?.isLost === true && last.native !== null ? "lost" : "fork";
};

/** What had it last, by the name that it has while it runs. */
const makeFromOf = (engines: Engines["Service"]) =>
  Effect.fnUntraced(function* (last: LastSaid | undefined) {
    if (last === undefined || last.engine === null) {
      return undefined;
    }
    const { engine, model, effort, profile } = last;
    const running = yield* engines.find(engine);
    return {
      engine,
      name: running?.engine.name ?? engine,
      model,
      effort,
      profile,
      ...(last.speed === undefined ? {} : { speed: last.speed }),
    } satisfies HandoverFrom;
  });

/** With which session a thread goes on: one that is there, one that takes up another, or one that is handed all of it. */
export const makeSessionPlanning = Effect.fn("makeSessionPlanning")(function* () {
  const sessions = yield* SessionStore;
  const atomically = yield* makeAtomically();
  const threads = yield* ThreadStore;
  const engines = yield* Engines;
  const services = yield* Effect.context<Engines | Projects>();
  const history = yield* History;
  const contexts = yield* Contexts;
  const handovers = yield* Handovers;
  const harnesses = yield* Harnesses;
  const fromOf = makeFromOf(engines);

  /** The engine that a thread is to go on with. */
  const runningFor = Effect.fnUntraced(function* (thread: Pick<Thread.Thread, "model" | "engine" | "projectId">) {
    const { model } = thread;
    const engineId = yield* Effect.provideContext(engineOf(thread), services);
    if (engineId === undefined) {
      return yield* new EngineMissing({
        text: `Nothing that runs agents offers the model ${model}. Choose another one.`,
      });
    }
    return (
      (yield* engines.find(engineId)) ??
      (yield* new EngineMissing({
        text: `This agent's harness (${engineId}) isn't running. Check Settings → Plugins, or choose a model with another harness.`,
      }))
    );
  });

  /** The session that was planned, or another one: it knows of what plugins put there up to `at`, and all after that. */
  const sessionAt = Effect.fnUntraced(function* (
    at: number,
    of: {
      readonly id: Thread.ThreadId;
      readonly branchId: Need["branchId"];
      readonly keeper: SessionKeeper;
      readonly planned?: EngineSessionId | undefined;
    },
  ) {
    const { id: threadId, branchId, keeper, planned } = of;
    return (
      planned ??
      (yield* sessions.add({ threadId, branchId, ...keeper, told: at, began: at })) ??
      (yield* Effect.die(new Error("The thread is gone")))
    );
  });

  /**
   * The session that a message goes to without anything being handed over: the one that goes on, one that takes up another
   * where that was, or the first one. Otherwise it says what has to be handed over.
   */
  const withoutHandover = Effect.fnUntraced(function* (
    id: Thread.ThreadId,
    { engine: { id: engine, name }, harness }: Pick<Need, "engine" | "harness">,
  ) {
    const keeper = { engine, harness };
    // One at a time, so that a thread has not two sessions for one message.
    yield* threads.takePositions(id, 0);
    const branchId = yield* history.branch(id);
    const session = yield* sessions.goingOn(branchId, keeper);
    if (session !== undefined && session.native !== null) {
      const from: From = { _tag: "Resume", native: session.native };
      return { _tag: "Session", sessionId: session.id, from, forkedFrom: undefined } as const;
    }
    const last = yield* sessions.lastSaid(branchId);
    if (last !== undefined && last.native !== null && last.at !== null && canFork(last, keeper)) {
      const from: From = { _tag: "Fork", native: last.native, at: last.at };
      // What came after it, it does not know.
      const sessionId = yield* sessionAt(last.position, { id, branchId, keeper, planned: session?.id });
      if (last.sessionId !== null) {
        yield* contexts.inherited({ to: sessionId, from: last.sessionId, position: last.position });
      }
      return { _tag: "Session", sessionId, from, forkedFrom: last.sessionId ?? undefined } as const;
    }
    // It was planned before, and the server stopped before the engine had it: what was made for it is there.
    const seed = session === undefined ? undefined : yield* contexts.beginning(session.id);
    if (session !== undefined && (seed !== undefined || last === undefined)) {
      const from: From = { _tag: "New", seed };
      return { _tag: "Session", sessionId: session.id, from, forkedFrom: undefined } as const;
    }
    if (last === undefined) {
      const from: From = { _tag: "New", seed: undefined };
      const sessionId = yield* sessionAt(0, { id, branchId, keeper });
      return { _tag: "Session", sessionId, from, forkedFrom: undefined } as const;
    }
    const need = {
      engine: { id: engine, name },
      harness,
      branchId,
      because: reasonOf(last, keeper),
      from: yield* fromOf(last),
    };
    return { _tag: "Need", ...need, last, planned: session?.id } as const;
  });

  /** Writes down what was made, and has the session that goes on with it. */
  const handedTo = Effect.fnUntraced(function* (
    id: Thread.ThreadId,
    { engine, harness, branchId, because, planned }: Wanting,
    { beginning, way, instead, why, used, upTo }: Made,
  ) {
    yield* history.note(id, {
      _tag: "Handover",
      engine: engine.name,
      because,
      how: way.name,
      way: way.id,
      ...(beginning.details === undefined ? {} : { details: beginning.details }),
      ...(instead === undefined ? {} : { instead }),
      ...(why === undefined ? {} : { why }),
      ...(Object.keys(used).length === 0 ? {} : { used }),
    });
    yield* threads.setHandover(id, null);
    const handover = { way: way.id, ...(beginning.details === undefined ? {} : { details: beginning.details }) };
    if (beginning._tag === "Return") {
      const { sessionId, missed } = beginning;
      // What it had is not what the thread had last, so that the thread says what is chosen now.
      const native = yield* sessions.returnTo(sessionId, { upTo, owes: missed !== undefined });
      if (missed !== undefined) {
        yield* contexts.began(sessionId, {
          id: MISSED,
          source: LOFT,
          title: "What it missed",
          text: missed,
          handover,
        });
      }
      const from: From = { _tag: "Resume", native: native ?? "" };
      return { sessionId, from };
    }
    const keeper = { engine: engine.id, harness };
    const sessionId = yield* sessionAt(upTo, { id, branchId, keeper, planned });
    yield* contexts.began(sessionId, {
      id: RECORDED,
      source: LOFT,
      title: way.name,
      text: beginning.text,
      handover,
    });
    const from: From = { _tag: "New", seed: beginning.text };
    return { sessionId, from };
  });

  /** Hands over what a session needs. Nothing if another version was chosen meanwhile, which goes on from somewhere else. */
  const handOver = Effect.fnUntraced(function* (
    thread: Handed,
    wanted: Wanting,
    showing: Showing,
    guard: Effect.Effect<void, LeaseLost>,
  ) {
    const { id } = thread;
    // Not in a transaction, as it may ask a model.
    const made = yield* handovers.make(thread, wanted, showing);
    return yield* Effect.gen(function* () {
      yield* guard;
      yield* threads.takePositions(id, 0);
      if ((yield* history.branch(id)) !== wanted.branchId) {
        return undefined;
      }
      if (made === undefined) {
        const { last, branchId, engine, harness, planned } = wanted;
        const keeper = { engine: engine.id, harness };
        const from: From = { _tag: "New", seed: undefined };
        return { sessionId: yield* sessionAt(last.position, { id, branchId, keeper, planned }), from };
      }
      return yield* handedTo(id, wanted, made);
    }).pipe(atomically, orDieAway);
  });

  return {
    plan: Effect.fn("EngineSessions.plan")(function* (thread, showing, guard): Effect.fn.Return<
      SessionPlan,
      EngineMissing | LeaseLost
    > {
      const wanted = yield* Effect.provideContext(engineOf(thread), services);
      const isOffered = (yield* engines.models).some(({ id, engine }) => id === thread.model && engine === wanted);
      // One that comes with more later may do without that for this model.
      yield* wanted === undefined || isOffered ? Effect.void : engines.awaited(wanted);
      const running = yield* runningFor(thread);
      const { id: engineId, name } = running.engine;
      const harness = yield* harnesses.behind(thread.model);
      for (;;) {
        const found = yield* Effect.andThen(
          guard,
          withoutHandover(thread.id, { engine: { id: engineId, name }, harness }),
        ).pipe(atomically, orDieAway);
        const session = found._tag === "Session" ? found : yield* handOver(thread, found, showing, guard);
        if (session !== undefined) {
          const { sessionId, from } = session;
          const forkedFrom = found._tag === "Session" ? found.forkedFrom : undefined;
          return {
            ...running,
            harness,
            sessionId,
            from,
            ...(forkedFrom === undefined ? {} : { forkedFrom }),
            isFirst: yield* ask(sessions.isFirst(sessionId)),
          };
        }
      }
    }),
    need: Effect.fn("EngineSessions.need")(function* (thread) {
      const running = yield* Effect.option(runningFor(thread));
      if (Option.isNone(running)) {
        return undefined;
      }
      const { id: engine, name } = running.value.engine;
      const harness = yield* harnesses.behind(thread.model);
      const keeper = { engine, harness };
      const branchId = yield* history.branch(thread.id);
      const last = yield* ask(sessions.lastSaid(branchId));
      return last === undefined ||
        canFork(last, keeper) ||
        (yield* ask(sessions.goingOn(branchId, keeper))) !== undefined
        ? undefined
        : {
            engine: { id: engine, name },
            harness,
            branchId,
            because: reasonOf(last, keeper),
            from: yield* fromOf(last),
          };
    }),
  } satisfies Pick<EngineSessions["Service"], "plan" | "need">;
});

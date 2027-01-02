import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { partsOf } from "@loft/domain/Model";
import type { EngineSessionId } from "@loft/domain/Engine";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Contexts } from "../context/Contexts.ts";
import { MISSED } from "../context/part.ts";
import { History } from "../history/History.ts";
import { SessionStore } from "../history/SessionStore.ts";
import type { Choice } from "../history/SessionStore.ts";
import { SessionStoreLive } from "../history/SessionStoreLive.ts";
import { ThreadStoreLive } from "../history/ThreadStoreLive.ts";
import { renderNews } from "../history/render/news.ts";
import { PluginRegistry } from "../registry/PluginRegistry.ts";
import { Engines } from "./Engines.ts";
import { EngineSessions } from "./EngineSessions.ts";
import type { SessionPlan } from "./EngineSessions.ts";
import { makeSessionPlanning } from "./sessionPlanning.ts";

export const makeEngineSessions = Effect.fn("makeEngineSessions")(function* () {
  const sessions = yield* SessionStore;
  const atomically = yield* makeAtomically();
  const engines = yield* Engines;
  const history = yield* History;
  const contexts = yield* Contexts;
  const { readingOf } = (yield* PluginRegistry).kinds;

  const missed = Effect.fn("EngineSessions.missed")(function* (sessionId: EngineSessionId) {
    const session = yield* ask(sessions.get(sessionId));
    const text = session?.owes === true ? yield* contexts.beginning(sessionId, MISSED) : undefined;
    return text === undefined ? undefined : { text, told: ask(sessions.settle(sessionId)) };
  });

  const cached = Effect.fnUntraced(function* (sessionId: EngineSessionId, until: number) {
    return yield* ask(sessions.setCachedUntil(sessionId, until));
  });

  const lost = Effect.fn("EngineSessions.lost")(function* ({ engine, sessionId, from }: SessionPlan) {
    if (from._tag !== "New") {
      yield* ask(sessions.lose(engine.id, from.native));
    }
    if (from._tag === "Fork") {
      // It never began, and the next one says that it did not take up the other.
      yield* ask(sessions.remove(sessionId));
    }
  });

  const choose: EngineSessions["Service"]["choose"] = Effect.fn("EngineSessions.choose")(function* (
    sessionId,
    { model, effort, setup, speed },
    guard,
  ) {
    const isSo = (now: Choice | undefined): now is undefined =>
      now === undefined || (now.model === model && now.effort === effort && now.speed === speed && now.isSetSo);
    // Mostly it is, which takes no transaction.
    if (isSo(yield* ask(sessions.choice(sessionId, setup)))) {
      return;
    }
    yield* Effect.gen(function* () {
      yield* guard;
      const now = yield* sessions.choice(sessionId, setup);
      if (isSo(now)) {
        return;
      }
      if (now.model !== null && now.threadId !== null) {
        const [before, next] = [partsOf(now.model), partsOf(model)];
        yield* history.note(now.threadId, {
          _tag: "Choice",
          engine: now.engine,
          model,
          effort,
          ...(speed === undefined && now.speed === undefined ? {} : { speed: speed ?? "normal" }),
          ...(setup === null ? {} : { profile: setup.profile }),
          ...(before.name === next.name && before.provider !== next.provider ? { through: next.provider } : {}),
        });
      }
      yield* sessions.setChoice(sessionId, { model, effort, setup, ...(speed === undefined ? {} : { speed }) });
    }).pipe(atomically, orDieAway);
  });

  const untold = Effect.fn("EngineSessions.untold")(function* (sessionId: EngineSessionId) {
    const session = yield* ask(sessions.get(sessionId));
    const items =
      session === undefined || session.threadId === null ? [] : yield* history.putAfter(session.threadId, session.told);
    const last = items.at(-1)?.position;
    const text = renderNews(items, readingOf);
    return text === undefined || last === undefined
      ? undefined
      : { text, told: ask(sessions.setTold(sessionId, last)) };
  });

  const tellAgain = Effect.fn("EngineSessions.tellAgain")(function* (sessionId: EngineSessionId) {
    yield* contexts.lost(sessionId, yield* orDieAway(atomically(sessions.tellAgain(sessionId))));
  });

  const { plan, need } = yield* makeSessionPlanning();

  const forgetGone = Effect.gen(function* () {
    const gone = yield* ask(sessions.gone);
    yield* Effect.forEach(
      gone,
      Effect.fnUntraced(
        function* ({ id, engine, native }) {
          const running = yield* engines.find(engine);
          if (native !== null) {
            if (running === undefined) {
              return;
            }
            yield* running.engine.forget(native);
          }
          yield* ask(sessions.forgotten(id));
        },
        Effect.ignore({ log: "Warn", message: "An engine did not forget a session" }),
      ),
      { discard: true },
    );
  });

  return EngineSessions.of({
    plan,
    need,
    missed,
    cached,
    lost,
    choose,
    untold,
    tellAgain,
    forgetGone,
  });
});

export const EngineSessionsLive = Layer.effect(EngineSessions, makeEngineSessions()).pipe(
  Layer.provide(Layer.merge(ThreadStoreLive, SessionStoreLive)),
);

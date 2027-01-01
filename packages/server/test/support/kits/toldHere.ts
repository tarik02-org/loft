import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { EngineId, EngineSessionId } from "@loft/domain/Engine";
import { PluginId } from "@loft/domain/Plugin";
import { ProjectId } from "@loft/domain/Project";
import { BranchId, ThreadId } from "@loft/domain/Thread";
import type { PartPlace } from "@loft/domain/ThreadContext";
import { ZoneId } from "@loft/domain/Zone";
import type { Whereabouts } from "@loft/plugin/server/Projects";
import type { PluginContext, Spoken } from "@loft/plugin/server/Told";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { makePlacedContexts } from "../../../src/agent/placedContexts.ts";
import { makeThreadContext } from "../../../src/agent/threadContext.ts";
import type { OfferedTools } from "../../../src/agent/threadContext.ts";
import { Changes } from "../../../src/changes/Changes.ts";
import { Contexts } from "../../../src/context/Contexts.ts";
import { makeContexts } from "../../../src/context/ContextsLive.ts";
import { contextStoreTest } from "../../../src/context/ContextStoreTest.ts";
import type { AroundContexts, SaidAt } from "../../../src/context/ContextStoreTest.ts";
import { instructionsOf } from "../../../src/context/part.ts";
import { Attachments } from "../../../src/files/Attachments.ts";
import { History } from "../../../src/history/History.ts";
import { ItemKinds } from "../../../src/history/ItemKinds.ts";
import type { Mark } from "../../../src/history/Mark.ts";
import { SessionStore } from "../../../src/history/SessionStore.ts";
import type { Session } from "../../../src/history/SessionStore.ts";
import { Plugins } from "../../../src/plugins/Plugins.ts";
import { Places } from "../../../src/repositories/Places.ts";
import { Threads } from "../../../src/threads/Threads.ts";

const NOTHING: Spoken = { writers: [], mentions: [] };
const somewhere: Whereabouts = {
  own: { id: ProjectId.make("a-project"), name: "Tides" },
  parents: [],
  zone: { id: ZoneId.make("a-zone"), repositories: [], allRepositories: [], environments: [] },
};

/**
 * What agents are told by plugins beside their conversations, without a Loft: `Contexts` and what each session is told as
 * they are, over a store in memory and conversations that a test has go on. `says` is what the plugin has to say.
 */
export const makeToldHere = Effect.gen(function* () {
  const around: AroundContexts = { threads: new Map(), sessions: new Map() };
  let said: ReadonlyArray<PluginContext> = [];
  let where = somewhere;
  let mark: Mark | null = null;

  const sessionOf = (id: EngineSessionId, threadId: ThreadId): Session => ({
    id,
    threadId,
    branchId: around.threads.get(threadId)?.branchId ?? null,
    engine: EngineId.make("simple"),
    native: "native",
    seen: 0,
    told: 0,
    began: 0,
    missed: [],
    isLost: false,
    owes: false,
  });
  const outside = Layer.mergeAll(
    WithoutDatabase,
    Layer.mock(SessionStore, {
      get: (id) =>
        Effect.sync(() => {
          const threadId = around.sessions.get(id);
          return threadId && sessionOf(id, threadId);
        }),
      last: (branchId) =>
        Effect.sync(() => {
          const found = [...around.sessions].findLast(
            ([, threadId]) => around.threads.get(threadId)?.branchId === branchId,
          );
          return found && sessionOf(...found);
        }),
      inherit: () => Effect.void,
    }),
    Layer.mock(History, {
      branch: (id) => Effect.orDie(Effect.fromNullishOr(around.threads.get(id)?.branchId)),
      // What was said is of no matter here, but for where it was.
      headsAfter: () => Effect.succeed([]),
      itemsAt: () => Effect.succeed([]),
    }),
    Layer.mock(Changes, { threads: Stream.never, server: "here" }),
    Layer.mock(ItemKinds, { readingOf: () => Option.none() }),
    Layer.mock(Attachments, {}),
    Layer.mock(Plugins, {
      ofHost: () => undefined,
      hooks: { answer: () => Effect.succeed(HttpServerResponse.empty()), list: Effect.succeed([]) },
      contexts: () =>
        Effect.sync(() => said.map((one) => Object.assign({ plugin: PluginId.make("teller"), name: "Teller" }, one))),
    }),
    Layer.mock(Places, { of: () => Effect.sync(() => where) }),
    Layer.mock(Threads, { markOfTurn: () => Effect.sync(() => mark) }),
  );
  const context = yield* Layer.build(
    Layer.provideMerge(Layer.effect(Contexts, makeContexts(contextStoreTest(around))), outside),
  );
  const contexts = Context.get(context, Contexts);

  const threadOf = (id: ThreadId) => Effect.orDie(Effect.fromNullishOr(around.threads.get(id)));
  const adds = Effect.fnUntraced(function* (id: ThreadId, one: Omit<SaidAt, "at" | "position">) {
    const thread = yield* threadOf(id);
    const position = (thread.said.at(-1)?.position ?? 0) + 1;
    const at = yield* Clock.currentTimeMillis;
    around.threads.set(id, { ...thread, said: [...thread.said, { ...one, position, at }] });
    return position;
  });
  const begin = (already: ReadonlyArray<SaidAt> = []) =>
    Effect.sync(() => {
      const id = ThreadId.make(crypto.randomUUID());
      const sessionId = EngineSessionId.make(crypto.randomUUID());
      around.threads.set(id, {
        projectId: somewhere.own.id,
        branchId: BranchId.make(crypto.randomUUID()),
        said: already,
      });
      around.sessions.set(sessionId, id);
      return { id, sessionId };
    });

  /** A server, which begins to work with sessions that are there. */
  const start = Effect.gen(function* () {
    const placed = yield* Effect.provideContext(makePlacedContexts(), context);
    return Effect.fnUntraced(function* ({
      id,
      sessionId,
    }: {
      readonly id: ThreadId;
      readonly sessionId: EngineSessionId;
    }) {
      const own = yield* Effect.provideContext(
        makeThreadContext({
          thread: { id, projectId: somewhere.own.id, parent: null },
          sessionId,
          own: [],
          ownChanges: [],
          isForOutside: Effect.sync(() => mark !== null),
          placed,
        }),
        context,
      );
      return {
        id,
        sessionId,
        equipped: (offered: ReadonlyArray<OfferedTools>) => own.equipped(offered),
        /** Has the agent answer a message, and gives what plugins said in its instructions and with that. */
        hears: Effect.fnUntraced(function* (spoken: Spoken = NOTHING) {
          const parts = yield* own.contributed;
          yield* own.instructed(parts);
          const news = yield* own.news(spoken);
          yield* adds(id, { kind: "User" });
          yield* news.told;
          yield* adds(id, { kind: "Assistant", sessionId });
          return { instructions: instructionsOf(parts), message: news.text };
        }),
      };
    });
  });

  return {
    contexts,
    start,
    begin: begin(),
    adds,
    /** Another thread that has all of one, whose session took that up. */
    fork: Effect.fnUntraced(function* (from: { readonly id: ThreadId; readonly sessionId: EngineSessionId }) {
      const { said: already } = yield* threadOf(from.id);
      const to = yield* begin(already);
      yield* contexts.inherited({ to: to.sessionId, from: from.sessionId, position: already.at(-1)?.position ?? 0 });
      return to;
    }),
    says: (...all: ReadonlyArray<PluginContext>) =>
      Effect.sync(() => {
        said = all;
      }),
    /** Has the project work with these repositories and no others. */
    worksWith: (...repositories: ReadonlyArray<string>) =>
      Effect.sync(() => {
        const zone = { id: ZoneId.make("a-zone"), repositories, allRepositories: repositories, environments: [] };
        where = { ...somewhere, zone };
      }),
    /** Whose word stands behind the turns from now on. */
    isWrittenTo: (next: Mark | null) =>
      Effect.sync(() => {
        mark = next;
      }),
    parts: (id: ThreadId) =>
      Effect.map(contexts.thread(id), ({ parts }) =>
        parts.map((part) => ({ id: part.id, place: part.place, state: part.state, problem: part.problem })),
      ),
    text: (threadId: ThreadId, place: PartPlace, id: string) =>
      contexts.text({ threadId, place, id }).pipe(Effect.orElseSucceed(() => "none")),
  };
});

import { ask as askStore } from "@loft/database/Store";
import { priceAt, speedFor } from "@loft/domain/Model";
import type * as Thread from "@loft/domain/Thread";
import { tokensOf } from "@loft/domain/Usage";
import { ModelFailed } from "@loft/plugin/server/Models";
import type { AskedAside, Ended } from "@loft/plugin/server/Threads";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { SideModels } from "../asking/SideModels.ts";
import { Engines } from "../engines/Engines.ts";
import { History } from "../history/History.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { EndedThreads } from "../threads/EndedThreads.ts";
import { Threads } from "../threads/Threads.ts";
import { AgentSessions } from "./AgentSessions.ts";
import { makeLeftAlone } from "./leftAlone.ts";

/** So many messages are looked at for the last one of the person. */
const LOOKED_AT = 20;
const CLOSED = "its session is closed";

/** Tells plugins what threads came to. */
export const serveEnded = Effect.gen(function* () {
  const engines = yield* Engines;
  const history = yield* History;
  const models = yield* SideModels;
  const sessions = yield* AgentSessions;
  const threads = yield* Threads;
  const threadStore = yield* ThreadStore;
  const { isAtRest } = yield* makeLeftAlone();

  const lastOf = (id: Thread.ThreadId, kind: "User" | "Assistant", most: number) =>
    history.itemsBefore(id, Number.MAX_SAFE_INTEGER, { kinds: [kind], most });

  const asideOf = Effect.fnUntraced(function* ({ id, model, speed }: Pick<Thread.Thread, "id" | "model" | "speed">) {
    const failed = (detail: string) => new ModelFailed({ model, detail, used: {} });
    const open = yield* sessions.held(id);
    const call = open?.lastCall();
    if (open?.aside === undefined || (call?.keptUntil ?? 0) <= (yield* Clock.currentTimeMillis)) {
      return undefined;
    }
    const offered = (yield* engines.models).find((one) => one.id === model && one.engine === open.engine.id);
    const ask = (question: string) =>
      Effect.gen(function* () {
        const session = yield* sessions.held(id);
        if (session?.aside === undefined) {
          return yield* failed(CLOSED);
        }
        const { text, used } = yield* session.aside(question).pipe(
          Effect.raceFirst(session.over),
          Effect.catchTag(["EngineGone", "LeaseLost", "SessionReplaced"], () => failed(CLOSED)),
          Effect.catchTag("EngineFailed", ({ cause }) => failed(cause instanceof Error ? cause.message : "it broke")),
        );
        yield* models.count({ threadId: id }, used);
        return text;
      }).pipe(Effect.scoped);
    return {
      ask,
      size: call?.used === undefined ? null : tokensOf(call.used),
      price: offered === undefined ? null : priceAt(offered.facts, speedFor(offered, speed)),
    } satisfies AskedAside;
  }, Effect.scoped);

  yield* (yield* EndedThreads).serve(
    Effect.fn("AgentRunner.ended")(function* (id) {
      if (!(yield* isAtRest(id)) || (yield* history.lastTurn(id)) !== "done") {
        return undefined;
      }
      if ((yield* askStore(threadStore.children(id))).some(({ state }) => state === "running")) {
        return undefined;
      }
      const asked = (yield* lastOf(id, "User", LOOKED_AT)).findLast(
        ({ content }) => content._tag === "User" && content.from === undefined,
      )?.content;
      const [last] = yield* lastOf(id, "Assistant", 1);
      if (asked?._tag !== "User" || last?.content._tag !== "Assistant") {
        return undefined;
      }
      return {
        at: `${yield* history.branch(id)} ${last.position}`,
        asked: asked.text,
        answered: last.content.text,
        aside: yield* asideOf(yield* threads.meta(id)),
      } satisfies Ended;
    }),
  );
});

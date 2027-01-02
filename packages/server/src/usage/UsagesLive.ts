import { query } from "@loft/database/statements";
import { ask, rows, uuid } from "@loft/database/Store";
import { UsageByModel } from "@loft/domain/Engine";
import { dearerAbove, roomOf } from "@loft/domain/Model";
import type { Price } from "@loft/domain/Model";
import { usesPlugin } from "@loft/domain/Settings";
import type * as Thread from "@loft/domain/Thread";
import type { ThreadId } from "@loft/domain/Thread";
import { addSpent, NOTHING_SPENT, spentOf } from "@loft/domain/Usage";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { PluginRegistry } from "../registry/PluginRegistry.ts";
import { workingWith } from "../threads/workingWith.ts";
import type { Engines } from "../engines/Engines.ts";
import { Projects } from "../projects/Projects.ts";
import { makeContextSize } from "../history/contextSize.ts";
import { History } from "../history/History.ts";
import { SessionStore } from "../history/SessionStore.ts";
import { SessionStoreLive } from "../history/SessionStoreLive.ts";
import { Threads } from "../threads/Threads.ts";
import { Usages } from "./Usages.ts";

const asUsages = rows(Schema.Struct({ usage: UsageByModel }));

export const makeUsages = Effect.fn("makeUsages")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const history = yield* History;
  const hooks = (yield* PluginRegistry).restHooks;
  const projects = yield* Projects;
  const sessions = yield* SessionStore;
  const threads = yield* Threads;
  const services = yield* Effect.context<Engines | Projects | Threads>();

  const sizeOf = makeContextSize(sql);

  /** Of the turns that were taken in these threads, also of those that an edit has left behind. */
  const spentIn = (condition: Statement.Fragment) =>
    sql`
      SELECT t.usage FROM turns t JOIN branches b ON b.id = t.branch_id JOIN threads o ON o.id = b.thread_id
      WHERE ${condition}
      UNION ALL
      -- What models were asked beside the conversation, which belongs to no turn.
      SELECT o.side_used FROM threads o WHERE ${condition}
    `.pipe(
      asUsages,
      query,
      Effect.map((all) => all.map(({ usage }) => spentOf(usage)).reduce(addSpent, NOTHING_SPENT)),
    );

  /** Whether a plugin has it summed up for a person who comes back to it too late. */
  const isSummedUpFirst = Effect.fnUntraced(function* (thread: Thread.Thread, size: number, price: Price | null) {
    const settings = yield* Effect.orDie(projects.settingsOf(thread));
    const option = (name: string) => Effect.sync(() => settings.pluginOptions.get(name)?.value);
    const said = yield* Effect.forEach(
      hooks.returning.all().filter(({ plugin }) => usesPlugin(settings, plugin)),
      ({ plugin, run }) =>
        Effect.suspend(() => run({ thread, size, price, option })).pipe(
          Effect.catchDefect((defect) =>
            Effect.as(Effect.logError("What a plugin says of a thread that rested broke", { plugin, defect }), false),
          ),
        ),
    );
    return said.includes(true);
  });

  const threadInUsages = Effect.fn("Usages.thread")(function* (id: ThreadId) {
    const thread = yield* threads.get(id);
    const context = yield* sizeOf(id);
    const { settings, engine } = yield* Effect.provideContext(workingWith(thread), services);
    const canCompact = engine?.can.compact === true && (yield* history.lastTurn(id)) !== undefined;
    const cachedUntil =
      canCompact && context !== null && thread.parent === null
        ? yield* ask(sessions.cachedUntil(yield* history.branch(id), engine.id))
        : undefined;
    const { price } = settings.model;
    return {
      context,
      window: roomOf(settings.model),
      dearerAbove: dearerAbove(settings.model.price),
      compactsAt: settings.compactAt,
      canCompact,
      sumsUpFirstFrom:
        cachedUntil !== undefined && context !== null && (yield* isSummedUpFirst(thread, context, price))
          ? cachedUntil
          : null,
      total: yield* spentIn(sql`o.id = ${uuid(id)}`),
      subagents: yield* spentIn(sql`o.parent_id = ${uuid(id)}`),
    };
  });

  return Usages.of({ thread: threadInUsages });
});

export const UsagesLive = Layer.effect(Usages, makeUsages()).pipe(Layer.provide(SessionStoreLive));

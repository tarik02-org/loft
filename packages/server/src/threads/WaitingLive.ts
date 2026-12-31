import { ask } from "@loft/database/Store";
import type { PluginId } from "@loft/domain/Plugin";
import type { ThreadId } from "@loft/domain/Thread";
import { waitsAmong } from "@loft/domain/WaitsFor";
import type { KnownWaits, WaitsFor } from "@loft/domain/WaitsFor";
import type { WaitingFor } from "@loft/plugin/server/Waits";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Waiting } from "./Waiting.ts";
import { WaitingStore } from "./WaitingStore.ts";
import { WaitingStoreLive } from "./WaitingStoreLive.ts";

export const makeWaiting = Effect.fn("makeWaiting")(function* () {
  const store = yield* WaitingStore;
  const ofPlugins = new Set<{ readonly plugin: PluginId; readonly waits: WaitingFor }>();

  const known = Effect.fnUntraced(function* (ids?: ReadonlyArray<ThreadId>) {
    const others = yield* Effect.forEach(
      ofPlugins,
      ({ plugin, waits }) =>
        Effect.suspend(() => waits.of(ids)).pipe(
          Effect.map((all) =>
            all.map(({ threadId, id, name, kind, since, at }) => {
              const one: WaitsFor = {
                _tag: "OfPlugin",
                plugin,
                id,
                name,
                kind,
                since,
                ...(at === undefined ? {} : { at }),
              };
              return { threadId, one };
            }),
          ),
          Effect.catchDefect((defect) =>
            Effect.as(Effect.logError("What a plugin has threads wait for is not known", { plugin, defect }), []),
          ),
        ),
      { concurrency: "unbounded" },
    );
    const byThread = Map.groupBy(others.flat(), ({ threadId }) => threadId);
    const own = yield* ask(ids === undefined ? store.goingOn([...byThread.keys()]) : store.known(ids));
    return own.map(({ id, isWorking, owed, own: ofLoft }): KnownWaits => ({
      id,
      isWorking,
      owed,
      own: [...ofLoft, ...(byThread.get(id) ?? []).map(({ one }) => one)],
    }));
  });

  return Waiting.of({
    of: Effect.fn("Waiting.of")(function* (id) {
      const ids = new Set([id]);
      let found: ReadonlyArray<KnownWaits> = [];
      let before = 0;
      // With those that are to answer it, those that are to answer these, and so on. All of them anew each time, so that
      // what counts is of one moment: one that has answered and rests since would look as if it never answered.
      while (before !== ids.size) {
        before = ids.size;
        found = yield* known([...ids]);
        found.forEach(({ owed }) => {
          owed.forEach(({ threadId }) => ids.add(threadId));
        });
      }
      const asRested = found.map((one) => (one.id === id ? Object.assign({}, one, { isWorking: false }) : one));
      return waitsAmong(asRested).get(id) ?? [];
    }),
    all: Effect.map(
      Effect.suspend(() => known()),
      (all) => new Map([...waitsAmong(all)].filter(([, waits]) => waits.length > 0)),
    ),
    register: (plugin, waits) =>
      Effect.asVoid(
        Effect.acquireRelease(
          Effect.sync(() => {
            const one = { plugin, waits };
            ofPlugins.add(one);
            return one;
          }),
          (one) => Effect.sync(() => ofPlugins.delete(one)),
        ),
      ),
  });
});

export const WaitingLive = Layer.effect(Waiting, makeWaiting()).pipe(Layer.provide(WaitingStoreLive));

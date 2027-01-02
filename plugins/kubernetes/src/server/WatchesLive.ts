import { ask } from "@loft/database/Store";
import { throughOutages } from "@loft/database/statements";
import type { ThreadId } from "@loft/domain/Thread";
import { Equipment } from "@loft/plugin/server/Equipment";
import { Threads } from "@loft/plugin/server/Threads";
import * as JsonText from "@loft/utils/JsonText";
import { keepLooking } from "@loft/utils/keepLooking";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { NOTICE } from "../Notice.ts";
import type { Notice } from "../Notice.ts";
import { WatchId } from "../Watch.ts";
import type { Watch } from "../Watch.ts";
import { refusal } from "./api/refusal.ts";
import type { ClusterRefusal } from "./api/refusal.ts";
import { Clusters } from "./Clusters.ts";
import { followLasting } from "./following.ts";
import type { Lasting } from "./following.ts";
import { nameOf } from "./object.ts";
import { Watches } from "./Watches.ts";
import { WatchStore } from "./WatchStore.ts";

/** Another server may have been asked to watch something, or a thread may be back. */
const ROUND = Duration.seconds(10);

/** What is waited for, whoever does. */
const sameOf = ({ clusterId, group, kind, namespace, name }: Watch): string =>
  JsonText.of([clusterId, group, kind, namespace, name]);

/** What one is told of that; nothing where it is no news for it. */
export const newsFor = ({ on, told }: Pick<Watch, "on" | "told">, lasting: Lasting) => {
  switch (lasting._tag) {
    case "Gone":
      return { state: "gone", isOver: true } as const;
    case "Ready":
      return on === "failed" ? undefined : ({ state: "ready", isOver: true } as const);
    case "Failed":
      return on === "ready" || (on === "failed" && told === "failed")
        ? undefined
        : ({ state: "failed", isOver: on === "settled" } as const);
  }
};

export const makeWatches = Effect.fn("makeWatches")(function* () {
  const store = yield* WatchStore;
  const clusters = yield* Clusters;
  const equipment = yield* Equipment;
  const threads = yield* Threads;
  const random = yield* SecureRandom.SecureRandom;
  const stirred = yield* Queue.sliding<void>(1);
  const stir = Effect.asVoid(Queue.offer(stirred, undefined));

  /** Not while the cluster is Off for the thread, or in another zone by now. */
  const isForThread = Effect.fnUntraced(
    function* (threadId: ThreadId, clusterId: string) {
      const { projectId } = yield* threads.get(threadId);
      return (yield* equipment.reachable(projectId, threadId)).some(({ row }) => row === clusterId);
    },
    Effect.catchTag("NotFound", () => Effect.succeed(false)),
  );

  const notify = (
    watch: Watch,
    cluster: string,
    resource: string,
    news: Omit<Notice, "cluster" | "note" | "resource">,
    isOver: boolean,
  ) =>
    threads.add(
      watch.threadId,
      // By its number the thread gets it once, also while two servers look for a moment.
      [{ key: `${watch.id}:${watch.count}`, item: NOTICE.make({ cluster, resource, ...news, note: watch.note }) }],
      {
        wakes: true,
        remember: ask(isOver ? store.remove(watch.id) : store.told(watch.id, watch.count, "failed")),
      },
    );

  /** Those of these that are still waited for: somebody may have ended one meanwhile. */
  const still = (ids: ReadonlySet<WatchId>) =>
    Effect.map(ask(store.list()), (all) => all.filter(({ id }) => ids.has(id)));

  const followAll = Effect.fnUntraced(function* (same: ReadonlyArray<Watch>) {
    const [first] = same;
    const reached = first && (yield* clusters.reach(first.clusterId));
    if (first === undefined || reached === undefined) {
      return;
    }
    const ids = new Set(same.map(({ id }) => id));
    const { name: cluster } = reached.cluster;
    let trouble = first.problem;
    const keepTrouble = (error: ClusterRefusal | undefined) =>
      Effect.suspend(() => {
        const problem = error === undefined ? null : error.detail;
        if (problem === trouble) {
          return Effect.void;
        }
        trouble = problem;
        return ask(store.trouble([...ids], problem));
      });
    const tellAll = (resource: string, lasting: Lasting) =>
      Effect.flatMap(still(ids), (all) =>
        Effect.forEach(
          all,
          (watch) => {
            const news = newsFor(watch, lasting);
            if (news === undefined) {
              // From now on it is news again if it fails.
              return lasting._tag === "Ready" && watch.told === "failed" ? ask(store.recovered(watch.id)) : Effect.void;
            }
            const { state, isOver } = news;
            const why =
              lasting._tag === "Failed"
                ? { reason: lasting.reason, ...(lasting.message === "" ? {} : { message: lasting.message }) }
                : {};
            return notify(watch, cluster, resource, { state, ...why }, isOver);
          },
          { discard: true },
        ),
      );

    yield* Effect.gen(function* () {
      const kind = (yield* reached.kinds).find((one) => one.group === first.group && one.kind === first.kind);
      if (kind === undefined) {
        return yield* refusal("Invalid", `${cluster} no longer has the kind ${first.kind}`);
      }
      const ref = { kind, name: first.name, namespace: first.namespace ?? undefined };
      return yield* followLasting(reached.api, ref, keepTrouble, (lasting) => tellAll(nameOf(ref), lasting));
    }).pipe(
      Effect.catchTag("ClusterRefusal", (error) =>
        error.reason._tag === "Forbidden" || error.reason._tag === "Invalid"
          ? Effect.flatMap(still(ids), (all) =>
              Effect.forEach(
                all,
                (watch) =>
                  notify(
                    watch,
                    cluster,
                    [watch.namespace, watch.kind, watch.name].filter((part) => part !== null).join("/"),
                    { state: "lost", message: error.detail },
                    true,
                  ),
                { discard: true },
              ),
            )
          : // The next round tries it again.
            keepTrouble(error),
      ),
    );
  });

  const work = Effect.gen(function* () {
    const following = yield* FiberMap.make<string>();
    /** Whom each tells. */
    const tells = new Map<string, ReadonlySet<WatchId>>();

    const round = Effect.gen(function* () {
      const all = yield* ask(store.list());
      const away = yield* threads.putAway([...new Set(all.map(({ threadId }) => threadId))]);
      const waited = yield* Effect.filter(
        all.filter(({ threadId }) => !away.has(threadId)),
        ({ threadId, clusterId }) => isForThread(threadId, clusterId),
      );
      const wanted = Map.groupBy(waited, sameOf);

      for (const key of [...tells.keys()].filter((one) => !wanted.has(one))) {
        tells.delete(key);
        yield* FiberMap.remove(following, key);
      }
      for (const [key, same] of wanted) {
        const known = tells.get(key);
        // For a new one it is looked at anew: what was known before may be from before what the agent has just done.
        if (!FiberMap.hasUnsafe(following, key) || same.some(({ id }) => known?.has(id) !== true)) {
          tells.set(key, new Set(same.map(({ id }) => id)));
          yield* FiberMap.run(
            following,
            key,
            throughOutages(followAll(same)).pipe(
              Effect.catchDefect((defect) => Effect.logError("A resource was not watched", { resource: key, defect })),
            ),
          );
        }
      }
    });

    yield* threads.putAways.pipe(
      Stream.runForEach(() => stir),
      Effect.forkScoped,
    );
    return yield* keepLooking({
      round: Effect.as(throughOutages(round), ROUND),
      news: Queue.take(stirred),
      broken: "What threads wait for in clusters was not looked at",
      afterBroken: ROUND,
    });
  }).pipe(Effect.scoped);

  return Watches.of({
    list: (of) => ask(store.list(of)),
    add: Effect.fn("Watches.add")(function* (watch) {
      const id = WatchId.make(yield* random.uuidV4());
      yield* ask(store.put({ ...watch, id, since: yield* Clock.currentTimeMillis }));
      yield* stir;
    }),
    stop: (id) => Effect.andThen(ask(store.remove(id)), stir),
    work,
  });
});

export const WatchesLive = Layer.effect(Watches, makeWatches());

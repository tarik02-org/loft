import { ask } from "@loft/database/Store";
import { throughOutages } from "@loft/database/statements";
import type { ThreadId } from "@loft/domain/Thread";
import { Equipment } from "@loft/plugin/server/Equipment";
import { Threads } from "@loft/plugin/server/Threads";
import * as JsonText from "@loft/utils/JsonText";
import { keepLooking } from "@loft/utils/keepLooking";
import * as Arr from "effect/Array";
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
import type { NewWatch, Watch } from "../Watch.ts";
import { isFinal, refusal } from "./api/refusal.ts";
import type { ClusterRefusal } from "./api/refusal.ts";
import { Clusters } from "./Clusters.ts";
import type { Reached } from "./Clusters.ts";
import { followLasting } from "./following.ts";
import type { Lasting } from "./following.ts";
import { nameOf } from "./object.ts";
import type { Named } from "./object.ts";
import { Watches } from "./Watches.ts";
import { WatchStore } from "./WatchStore.ts";

/** Another server may have been asked to watch something, or a thread may be back. */
const ROUND = Duration.seconds(10);

/** What is waited for, whoever does. */
const sameOf = ({ clusterId, group, kind, namespace, name }: Watch): string =>
  JsonText.of([clusterId, group, kind, namespace, name]);
const namedIn = ({ group, kind, namespace, name }: Watch): Named => ({
  kind: { group, kind },
  namespace: namespace ?? undefined,
  name,
});

type News = Pick<Notice, "state" | "reason" | "message">;
/** What follows for one that waits from what has come. */
type Step =
  | { readonly _tag: "Nothing" }
  /** It is news again if it fails from now on. */
  | { readonly _tag: "Recover" }
  | { readonly _tag: "Tell"; readonly news: News }
  /** The thread is told, and no longer waits. */
  | { readonly _tag: "End"; readonly news: News };
const NOTHING: Step = { _tag: "Nothing" };

export const stepFor = ({ on, told }: Pick<Watch, "on" | "told">, lasting: Lasting): Step => {
  switch (lasting._tag) {
    case "Gone":
      return { _tag: "End", news: { state: "gone" } };
    case "Ready":
      return on !== "failed"
        ? { _tag: "End", news: { state: "ready" } }
        : told === "failed"
          ? { _tag: "Recover" }
          : NOTHING;
    case "Failed": {
      const { reason, message } = lasting;
      const news: News = { state: "failed", reason, ...(message === "" ? {} : { message }) };
      switch (on) {
        case "ready":
          return NOTHING;
        case "failed":
          return told === "failed" ? NOTHING : { _tag: "Tell", news };
        case "settled":
          return { _tag: "End", news };
      }
    }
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

  const take = Effect.fnUntraced(function* (watch: Watch, { cluster }: Reached, step: Step) {
    switch (step._tag) {
      case "Nothing":
        return;
      case "Recover":
        yield* ask(store.recovered(watch.id));
        return;
      case "Tell":
      case "End": {
        const resource = nameOf(namedIn(watch));
        const item = NOTICE.make({ cluster: cluster.name, resource, ...step.news, note: watch.note });
        // By its number the thread gets it once, also while two servers look for a moment.
        yield* threads.add(watch.threadId, [{ key: `${watch.id}:${watch.count}`, item }], {
          wakes: true,
          remember: ask(step._tag === "End" ? store.remove(watch.id) : store.failed(watch.id, watch.count)),
        });
      }
    }
  });

  /** Looks at one resource for all that wait for it, until it is interrupted or Loft may not look any more. */
  const followFor = Effect.fnUntraced(function* (same: Arr.NonEmptyReadonlyArray<Watch>) {
    const [first] = same;
    const reached = yield* clusters.reach(first.clusterId);
    if (reached === undefined) {
      return;
    }

    const ids = same.map(({ id }) => id);
    /** Somebody may have ended one meanwhile. */
    const tellAll = Effect.fnUntraced(function* (stepOf: (watch: Watch) => Step) {
      const still = (yield* ask(store.list())).filter(({ id }) => ids.includes(id));
      yield* Effect.forEach(still, (watch) => take(watch, reached, stepOf(watch)), { discard: true });
    });

    let trouble = first.problem;
    const keepTrouble = (error: ClusterRefusal | undefined) =>
      Effect.suspend(() => {
        const problem = error?.detail ?? null;
        if (problem === trouble) {
          return Effect.void;
        }
        trouble = problem;
        return ask(store.trouble(ids, problem));
      });

    const follow = Effect.gen(function* () {
      const named = namedIn(first);
      const kind = (yield* reached.kinds).find((one) => one.group === first.group && one.kind === first.kind);
      if (kind === undefined) {
        return yield* refusal("Invalid", `${reached.cluster.name} no longer has the kind ${first.kind}`);
      }
      return yield* followLasting(reached.api, { ...named, kind }, keepTrouble, (lasting) =>
        tellAll((watch) => stepFor(watch, lasting)),
      );
    });
    yield* Effect.catchTag(follow, "ClusterRefusal", (error) =>
      isFinal(error)
        ? tellAll(() => ({ _tag: "End", news: { state: "lost", message: error.detail } }))
        : // The next round tries it again.
          keepTrouble(error),
    );
  });

  /** All that somebody waits for now, by what it is. */
  const wanted = Effect.gen(function* () {
    const all = yield* ask(store.list());
    const away = yield* threads.putAway([...new Set(all.map(({ threadId }) => threadId))]);
    const waited = yield* Effect.filter(
      all.filter(({ threadId }) => !away.has(threadId)),
      ({ threadId, clusterId }) => isForThread(threadId, clusterId),
    );
    return new Map(Object.entries(Arr.groupBy(waited, sameOf)));
  });

  const work = Effect.gen(function* () {
    const following = yield* FiberMap.make<string>();
    /** Whom each tells. */
    const tells = new Map<string, ReadonlySet<WatchId>>();

    const round = Effect.gen(function* () {
      const now = yield* wanted;
      for (const key of [...tells.keys()].filter((one) => !now.has(one))) {
        tells.delete(key);
        yield* FiberMap.remove(following, key);
      }
      for (const [key, same] of now) {
        const known = tells.get(key);
        // For a new one it is looked at anew: what was known before may be from before what the agent has just done.
        if (!FiberMap.hasUnsafe(following, key) || same.some(({ id }) => known?.has(id) !== true)) {
          tells.set(key, new Set(same.map(({ id }) => id)));
          yield* throughOutages(followFor(same)).pipe(
            Effect.catchDefect((defect) => Effect.logError("A resource was not watched", { resource: key, defect })),
            FiberMap.run(following, key),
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

  const list = (of?: ReadonlyArray<ThreadId>) => ask(store.list(of));

  const add = Effect.fn("Watches.add")(function* (watch: Omit<NewWatch, "id" | "since">) {
    const id = WatchId.make(yield* random.uuidV4());
    yield* ask(store.put({ ...watch, id, since: yield* Clock.currentTimeMillis }));
    yield* stir;
  });

  const stop = Effect.fn("Watches.stop")(function* (id: WatchId) {
    yield* ask(store.remove(id));
    yield* stir;
  });

  return Watches.of({ list, add, stop, work });
});

export const WatchesLive = Layer.effect(Watches, makeWatches());

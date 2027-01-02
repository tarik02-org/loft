import type { EnvironmentId } from "@loft/domain/Environment";
import type { NotFound, Rejected } from "@loft/domain/error";
import { keepLooking } from "@loft/utils/keepLooking";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import type { EnvironmentProvider } from "@loft/plugin/server/EnvironmentProvider";

import { EnvironmentProviders } from "../environments/EnvironmentProviders.ts";
import { MachineRecords } from "../environments/MachineRecords.ts";
import type { MachineRecord, Queued } from "../environments/MachineStore.ts";
import { phase } from "./machinePhase.ts";

/** One that sleeps is started to be archived, and a server has only room for a few more that are awake. */
export const AT_ONCE = 3;
/** Another server may have been asked. */
const LOOK_AGAIN = Duration.minutes(1);

const waits = (queued: Queued | null): queued is Queued => queued?.refused === null;

/** Whether this still waits, and nobody has stopped it, or came to the machine meanwhile. */
export type StillWaits = (now: Pick<MachineRecord, "queued">) => boolean;

/**
 * What a person has asked of many machines, done to a few at a time. One counts until it is where it should be, or has a
 * problem: then the rounds of `machineKeeper` try it again, and others go on.
 */
export const makeMachineQueue = Effect.fn("makeMachineQueue")(function* (
  /** Changes a machine only if it still waits, in the same change that takes it out of the queue. */
  begin: (id: EnvironmentId, queued: Queued, stillWaits: StillWaits) => Effect.Effect<void, NotFound | Rejected>,
  paceOf: (provider: EnvironmentProvider) => "free" | "one" | "wait",
) {
  const records = yield* MachineRecords;
  const providers = yield* EnvironmentProviders;
  const stirred = yield* Queue.sliding<void>(1);
  const stir = Queue.offer(stirred, undefined);
  /** Those that are just begun here. */
  const taken = new Set<EnvironmentId>();

  const next = Effect.gen(function* () {
    const byId = new Map(
      (yield* providers.all).flatMap((one) => (one.away === undefined ? [[one.id, one] as const] : [])),
    );
    const alive = yield* records.alive;
    const archiving = new Set(
      alive.flatMap((record) => (taken.has(record.id) || phase(record).archiving ? [record.spec.provider] : [])),
    );
    let first: { id: EnvironmentId; queued: Queued } | undefined;
    for (const { id, state, queued, spec } of alive) {
      if (!waits(queued) || taken.has(id) || (first && queued.at >= first.queued.at)) {
        continue;
      }
      // Only deletion can be requested while the provider is away.
      const provider = byId.get(spec.provider);
      if (!provider && queued.to !== "deleted") {
        continue;
      }
      if (provider && state === "cold" && (queued.to === "archived" || queued.to === "renewed")) {
        const pace = paceOf(provider);
        if (pace === "wait" || (pace === "one" && archiving.has(spec.provider))) {
          continue;
        }
      }
      first = { id, queued };
    }
    if (first !== undefined) {
      taken.add(first.id);
    }
    return first;
  });

  /** Returns once a place is free for another one. */
  const arrived = Effect.fnUntraced(function* (id: EnvironmentId) {
    const provider = (yield* records.get(id))?.spec.provider;
    const there = (yield* providers.all).find((one) => one.id === provider);
    if (there !== undefined) {
      yield* Effect.raceFirst(
        records.until(id, (record) => record === undefined || record.problem !== null || phase(record).settled),
        providers.gone(there),
      );
    }
  });

  const round = Effect.gen(function* () {
    const one = yield* next;
    if (one === undefined) {
      return LOOK_AGAIN;
    }
    yield* stir;
    const { id } = one;
    const stillWaits: StillWaits = ({ queued }) => waits(queued) && queued.at === one.queued.at;
    const becomes = (queued: Queued | null) => records.change(id, (now) => (stillWaits(now) ? { queued } : undefined));
    yield* begin(id, one.queued, stillWaits).pipe(
      // There may have been nothing to do.
      Effect.andThen(becomes(null)),
      Effect.catchTags({
        // Of a machine that is deleted, nothing waits any more.
        NotFound: () => becomes({ ...one.queued, refused: "Its template was deleted" }),
        Rejected: ({ detail }) => becomes({ ...one.queued, refused: detail }),
      }),
      Effect.ensuring(Effect.sync(() => taken.delete(id))),
    );
    yield* arrived(id);
    return Duration.zero;
  });
  yield* keepLooking({
    round,
    news: Queue.take(stirred),
    broken: "What was asked of many machines was not gone on with",
    afterBroken: LOOK_AGAIN,
  }).pipe(Effect.forkScoped, Effect.replicateEffect(AT_ONCE, { discard: true }));

  yield* providers.changes.pipe(
    Stream.runForEach(() => stir),
    Effect.forkScoped,
  );

  return { stir };
});

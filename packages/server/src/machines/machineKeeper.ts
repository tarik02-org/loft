import { asked, orDieAway } from "@loft/database/Store";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { ProviderId } from "@loft/domain/Template";
import type { EnvironmentProvider } from "@loft/plugin/server/EnvironmentProvider";
import { keepLooking } from "@loft/utils/keepLooking";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { Changes } from "../changes/Changes.ts";
import { EnvironmentProviders } from "../environments/EnvironmentProviders.ts";
import { isAwake, MachineRecords } from "../environments/MachineRecords.ts";
import { MachineStore } from "../environments/MachineStore.ts";
import type { MachineRecord } from "../environments/MachineStore.ts";
import { makeMachineComparing } from "./machineComparing.ts";
import type { MachineHolds } from "./machineHolds.ts";
import type { MachineLimits } from "./machineLimits.ts";
import { AFRESH, makeMachineSteps } from "./machineSteps.ts";
import { isDue, makeMachineWork, mayGoOn } from "./machineWork.ts";
import { makeRoomKeeper } from "./roomKeeper.ts";

const LOOK_AGAIN = Duration.minutes(1);

/** Whether its project is gone, and nobody wants it for itself. */
const isAbandoned = ({ projectId, kept, wanted }: MachineRecord) => projectId === null && !kept && wanted !== "deleted";

/**
 * Brings machines to where they should be, in the background: one step after another, in rounds, and by comparing them
 * with what their providers have.
 */
export const makeMachineKeeper = Effect.fn("makeMachineKeeper")(function* (holds: MachineHolds, limits: MachineLimits) {
  const store = yield* MachineStore;
  const records = yield* MachineRecords;
  const providers = yield* EnvironmentProviders;
  const changes = yield* Changes;
  const steps = yield* makeMachineSteps(limits);
  const work = yield* makeMachineWork(steps);

  const stirred = yield* Queue.sliding<void>(1);
  const stir = Queue.offer(stirred, undefined);
  /** Said when a provider came: what it has may have changed while it was away. */
  const arrivals = yield* Queue.sliding<void>(1);
  const comparing = yield* makeMachineComparing({ steps, work, stir });
  const room = yield* makeRoomKeeper(limits, stir);

  const abandon = Effect.gen(function* () {
    yield* Effect.forEach(
      (yield* records.alive).filter(isAbandoned),
      ({ id }) => records.change(id, (now) => (isAbandoned(now) ? { ...AFRESH, wanted: "deleted" } : undefined)),
      { discard: true },
    );
  });

  const rest = Effect.fnUntraced(function* (record: MachineRecord, now: number, provider?: EnvironmentProvider) {
    // Several that are archived at once would fill a disk that is almost full.
    const isHeldUp = record.state === "cold" && provider !== undefined && room.isTight(provider);
    if (isHeldUp || holds.isInUse(record.id, now)) {
      return;
    }
    const nextOf = yield* limits.nextBy(record);
    const dueOf = (one: MachineRecord) => {
      const next = nextOf(one);
      return next !== null && next.at <= now ? next.state : undefined;
    };
    if (dueOf(record) === undefined || (record.state === "hot" && (yield* holds.inTurn(record.id, now)))) {
      return;
    }
    yield* records.change(record.id, (latest) => {
      // Somebody may have come back to it since it was read, or have it kept, or its provider may have come back, whose
      // time away is not counted yet.
      const isAsRead = latest.awaySince === null && latest.lastActiveAt <= record.lastActiveAt;
      const due = isAsRead ? dueOf(latest) : undefined;
      return due === undefined ? undefined : { ...AFRESH, wanted: due };
    });
  });

  const check = Effect.fnUntraced(function* (record: MachineRecord) {
    const { id, ref, lastActiveAt } = record;
    if (
      !isAwake(record) ||
      record.checkouts !== null ||
      ref === null ||
      holds.isInUse(id, yield* Clock.currentTimeMillis)
    ) {
      return;
    }
    const provider = (yield* providers.all).find((one) => one.id === record.spec.provider);
    if (provider === undefined || provider.away !== undefined) {
      return;
    }
    holds.beforeCheck(id);
    const left = yield* steps.check(record, provider, ref);
    // Even an unsuccessful look counts as an attempt. Missing paths still hold the project.
    yield* records.change(id, (latest) =>
      isAwake(latest) && latest.lastActiveAt === lastActiveAt && latest.checkouts === null
        ? { checkouts: left ?? [] }
        : undefined,
    );
  });

  const round = Effect.gen(function* () {
    yield* abandon;
    // A provider may come later than this server starts. Until then nothing is wrong with its machines, and while one is
    // away, time stands still for what it made: nothing is to be deleted as soon as it is back.
    const known = new Map((yield* providers.all).map((provider) => [provider.id, provider]));
    const present = [...known.values()].flatMap(({ id, away }) => (away === undefined ? [id] : []));
    yield* orDieAway(asked(store.notePresent(present)));
    const now = yield* Clock.currentTimeMillis;
    yield* Effect.forEach(yield* records.alive, (record) => rest(record, now, known.get(record.spec.provider)), {
      discard: true,
    });
    const alive = yield* records.alive;
    const tightBusy = new Set<ProviderId>(
      alive.flatMap(({ state, wanted, leaving, spec }) =>
        state === "cold" && wanted === "archived" && leaving !== null ? [spec.provider] : [],
      ),
    );
    for (const record of alive) {
      const provider = known.get(record.spec.provider);
      if (isDue(record, now) && mayGoOn(record, provider)) {
        if (
          record.state === "cold" &&
          record.wanted === "archived" &&
          provider !== undefined &&
          room.isTight(provider)
        ) {
          if (record.leaving === null && tightBusy.has(provider.id)) {
            continue;
          }
          tightBusy.add(provider.id);
        }
        yield* work.start(record.id);
      }
    }
  });

  // What time passed while no server ran is not time that nobody needed them.
  yield* Effect.forEach(
    yield* records.alive,
    ({ id }) => records.change(id, ({ wanted }) => (wanted === "hot" ? { lastActiveAt: "now" } : undefined)),
    { discard: true },
  );
  yield* keepLooking({
    round: Effect.as(round, LOOK_AGAIN),
    news: Queue.take(stirred),
    broken: "Machines were not looked at",
    afterBroken: LOOK_AGAIN,
  }).pipe(Effect.forkScoped);
  yield* keepLooking({
    round: Effect.as(comparing.compareAll(false), LOOK_AGAIN),
    news: Queue.take(arrivals),
    broken: "Machines were not compared",
    afterBroken: LOOK_AGAIN,
  }).pipe(Effect.forkScoped);
  let known: ReadonlySet<EnvironmentProvider> = new Set();
  yield* providers.changes.pipe(
    Stream.runForEach(
      Effect.fnUntraced(function* () {
        const now = yield* providers.all;
        for (const { id } of now.filter((one) => !known.has(one))) {
          comparing.forget(id);
          yield* Queue.offer(arrivals, undefined);
        }
        known = new Set(now);
        yield* changes.tell("environmentProviders");
        yield* stir;
      }),
    ),
    Effect.forkScoped,
  );

  return {
    /** Has it look now. */
    stir,
    /** Does what is due, and compares all with what providers have. */
    look: Effect.all([round, room.look, comparing.compareAll(true)], { discard: true }),
    standingOf: comparing.standingOf,
    takenBy: comparing.takenBy,
    queuePace: room.queuePace,
    alone: work.alone,
    checkOnSettle: (id: EnvironmentId) => work.alone(id, check).pipe(Effect.ensuring(stir)),
  };
});
export type MachineKeeper = Effect.Success<ReturnType<typeof makeMachineKeeper>>;

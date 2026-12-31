import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import type { ProviderId } from "@loft/domain/Template";
import type { EnvironmentProvider } from "@loft/plugin/server/EnvironmentProvider";
import { keepLooking } from "@loft/utils/keepLooking";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { EnvironmentProviders } from "../environments/EnvironmentProviders.ts";
import { MachineRecords } from "../environments/MachineRecords.ts";
import { MachineStore } from "../environments/MachineStore.ts";
import type { MachineChange, MachineRecord } from "../environments/MachineStore.ts";
import { AtWork } from "../projects/AtWork.ts";
import { Projects } from "../projects/Projects.ts";
import { CheckoutStore } from "../repositories/CheckoutStore.ts";
import type { MachineLimits } from "./machineLimits.ts";
import { AFRESH } from "./machineSteps.ts";
import { isAsleep, nextForRoom } from "./makingRoom.ts";
import type { Sleeping } from "./makingRoom.ts";
import { roomOf } from "./room.ts";

const LOOK_AGAIN = Duration.minutes(1);

/** One whose archive did not go, and that would be woken for it again and again beside all others. */
const isTriedAgain = ({ state, wanted, problem, leaving, renewing, kept }: MachineRecord): boolean =>
  !kept &&
  state === "cold" &&
  wanted === "archived" &&
  problem !== null &&
  leaving !== "destroying" &&
  renewing === null;
const sleepsOn = (record: MachineRecord): MachineChange | undefined =>
  isTriedAgain(record) ? { ...AFRESH, wanted: "cold" } : undefined;

/** Archives machines that sleep before the disk of their provider is full. */
export const makeRoomKeeper = Effect.fn("makeRoomKeeper")(function* (
  limits: MachineLimits,
  stir: Effect.Effect<unknown>,
) {
  const store = yield* MachineStore;
  const records = yield* MachineRecords;
  const providers = yield* EnvironmentProviders;
  const projects = yield* Projects;
  const atWork = yield* AtWork;
  const checkouts = yield* CheckoutStore;
  const atomically = yield* makeAtomically;

  /** Those that have room as far as this server knows, or of which nobody can know it. */
  const roomy = new Set<ProviderId>();
  /** Those that are tight, and where Loft has nothing left to archive by itself. */
  const stuck = new Set<ProviderId>();

  /** Those that somebody may need soon. */
  const spared = Effect.gen(function* () {
    const busy = yield* atWork.projects;
    const attached = new Set(
      (yield* projects.list).filter(({ id }) => busy.has(id)).flatMap(({ environmentIds }) => environmentIds),
    );
    return ({ id, projectId }: MachineRecord) => attached.has(id) || (projectId !== null && busy.has(projectId));
  });

  /** Nothing if it does not say how much room they take, as a program from before there was this. */
  const sleepingOn = Effect.fnUntraced(function* (provider: EnvironmentProvider, own: ReadonlyArray<MachineRecord>) {
    const seen = (yield* provider.list).filter(({ state }) => state === "cold");
    if (seen.some(({ takes }) => takes === undefined)) {
      return undefined;
    }
    const sizes = new Map(seen.map(({ label, takes = 0 }) => [label, takes]));
    const isSpared = yield* spared;
    const asleep = own.filter((record) => isAsleep(record) && sizes.has(record.id));
    // Git said nothing of some, and others came to be known since.
    const unseen = new Set(
      (yield* ask(checkouts.at(asleep.map(({ id }) => id)))).flatMap(({ environmentId, path }) => {
        const seenIn = asleep.find(({ id }) => id === environmentId)?.checkouts ?? [];
        return seenIn.some((one) => one.path === path) ? [] : [environmentId];
      }),
    );
    return yield* Effect.forEach(
      asleep,
      Effect.fnUntraced(function* (record): Effect.fn.Return<Sleeping> {
        const { archiveAfterDays } = yield* limits.settingsOf(record);
        return {
          record,
          bytes: sizes.get(record.id) ?? 0,
          isUnseen: unseen.has(record.id),
          // Somebody has said that it is never to be archived.
          isSpared: archiveAfterDays === 0 || isSpared(record),
        };
      }),
    );
  });

  const lookAt = Effect.fnUntraced(function* (provider: EnvironmentProvider) {
    const { id } = provider;
    const isOpen = (yield* ask(store.rooms)).some((room) => room.provider === id && room.until === null);
    const room = yield* roomOf(provider);
    const now = yield* Clock.currentTimeMillis;
    if (room === undefined) {
      roomy.add(id);
      stuck.delete(id);
      yield* isOpen
        ? ask(store.changeRoom(id, (known) => known && { ...known, until: now, stuck: null }))
        : Effect.void;
      return;
    }
    if (!isOpen && room.free >= room.marks.below) {
      roomy.add(id);
      stuck.delete(id);
      return;
    }
    const own = (yield* records.alive).filter(({ spec }) => spec.provider === id);
    const sleeping = yield* sleepingOn(provider, own);
    if (sleeping === undefined) {
      roomy.add(id);
      stuck.delete(id);
      return;
    }
    roomy.delete(id);
    yield* Effect.forEach(own.filter(isTriedAgain), (record) => records.change(record.id, sleepsOn), { discard: true });
    const { chosen, isStuck, isDone } = yield* Effect.gen(function* () {
      // Another server that looks at the same time does so before or after this.
      yield* store.lockCount;
      const latest = (yield* store.alive).filter(({ spec }) => spec.provider === id);
      const known = (yield* store.rooms).find((one) => one.provider === id);
      const next = nextForRoom({
        provider: id,
        now,
        ...room,
        room: known,
        records: latest,
        sleeping: sleeping.flatMap((one) => {
          const record = latest.find((other) => other.id === one.record.id);
          return record === undefined ? [] : [{ ...one, record }];
        }),
      });
      const { archive, room: changed } = next;
      if (archive !== undefined) {
        const isChanged = yield* store.change(archive, (record) =>
          // Somebody may have come back to it, or have it kept, a moment ago.
          isAsleep(record) && !record.kept ? { ...AFRESH, wanted: "archived", archivedEarly: true } : undefined,
        );
        if (isChanged === undefined) {
          return { chosen: undefined, isStuck: known?.until === null && known.stuck !== null, isDone: false };
        }
      }
      yield* changed === undefined ? Effect.void : store.changeRoom(id, () => changed);
      const after = changed ?? known;
      return {
        chosen: archive,
        isStuck: after !== undefined && after.until === null && after.stuck !== null,
        isDone: after === undefined || after.until !== null,
      };
    }).pipe(atomically, orDieAway);
    if (isDone) {
      roomy.add(id);
      stuck.delete(id);
    } else if (isStuck) {
      stuck.add(id);
    } else {
      stuck.delete(id);
    }
    if (chosen !== undefined) {
      yield* records.changed(chosen);
      yield* stir;
    }
  });

  const round = Effect.gen(function* () {
    const present = (yield* providers.all).filter(({ away }) => away === undefined);
    // One that was away may be full by now.
    for (const id of [...roomy].filter((one) => !present.some((provider) => provider.id === one))) {
      roomy.delete(id);
    }
    for (const id of [...stuck].filter((one) => !present.some((provider) => provider.id === one))) {
      stuck.delete(id);
    }
    yield* Effect.forEach(
      present,
      (provider) =>
        lookAt(provider).pipe(
          Effect.catchTag("ProviderError", (error) =>
            Effect.logDebug("A provider did not say how much room it has", { provider: provider.id, error }),
          ),
          Effect.raceFirst(providers.gone(provider)),
        ),
      { concurrency: "unbounded", discard: true },
    );
  });

  yield* keepLooking({
    round: Effect.as(round, LOOK_AGAIN),
    news: Effect.never,
    broken: "It was not looked whether there is room for machines",
    afterBroken: LOOK_AGAIN,
  }).pipe(Effect.forkScoped);

  return {
    look: round,
    /** Whether machines that sleep there go into the archive one at a time, as there is little room, or may be. */
    isTight: ({ id, keepsFree }: EnvironmentProvider) => keepsFree !== undefined && !roomy.has(id),
    /** How the queue of many machines may archive or renew sleeping ones on a provider. */
    queuePace: ({ id, keepsFree }: EnvironmentProvider): "free" | "one" | "wait" =>
      keepsFree === undefined || roomy.has(id) ? "free" : stuck.has(id) ? "one" : "wait",
  };
});

import { roomText } from "@loft/domain/Vitals";
import * as Plural from "@loft/utils/Plural";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Duration from "effect/Duration";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { Stuck } from "@loft/domain/Room";
import type { ProviderId } from "@loft/domain/Template";

import type { LeftCheckout } from "../environments/LeftCheckout.ts";
import type { MachineRecord } from "../environments/MachineStore.ts";
import type { MakingRoom } from "../environments/MakingRoom.ts";
import { hasWork } from "./leftCheckouts.ts";

/** What else is written there meanwhile, by machines that are awake or by others. */
const SPARE = 5 * 1024 ** 3;
/** Some file systems know only later that there is room again, such as ZFS. */
const KNOWN_LATE = Duration.toMillis("1 minute");
/** After so many it is looked at whether that has helped. */
const FEW = 3;
/** At least that part of what they took has to be free by then. */
const HELPS = 1 / 4;
const AFTER_VAIN = Duration.toMillis("1 day");
/** One may be broken by itself. With the second one it is something else, such as the storage. */
const FAILURES = 2;
const AFTER_FAILURES = Duration.toMillis("1 hour");

/** One that sleeps, and how much room it takes. */
export interface Sleeping {
  readonly record: MachineRecord;
  readonly bytes: number;
  /** Somebody may need it soon. */
  readonly isSpared: boolean;
  /** One of its checkouts was not looked at. */
  readonly isUnseen: boolean;
}

/** To wake one, which is what packing its folders takes, it is there twice for a moment. */
export const fits = (bytes: number, free: number): boolean => bytes + SPARE <= free;

/** Whether something of its work is nowhere else. Its archive may have that. */
const hasOwnWork = ({ checkouts }: MachineRecord): boolean => checkouts?.some(hasWork) === true;

/** Whether an archive with these folders has it. They may be others than when it was looked at. */
const isPacked = ({ place }: LeftCheckout, folders: ReadonlyArray<string>): boolean =>
  place !== undefined &&
  folders.some(
    (folder) => place.folders.includes(folder) || (folder.startsWith("/") && PosixPath.isWithin(place.path, folder)),
  );

/** Whether its archive would lose work, or nobody knows that it would not. */
export const wouldLoseWork = (checkouts: ReadonlyArray<LeftCheckout> | null, folders: ReadonlyArray<string>): boolean =>
  checkouts === null || checkouts.some((one) => hasWork(one) && !isPacked(one, folders));

/** As far as is known of one that sleeps. */
const isUnsafe = ({ record: { checkouts, spec }, isUnseen }: Sleeping): boolean =>
  isUnseen || wouldLoseWork(checkouts, spec.folders);

/** At rest, and nobody wants anything of it. */
export const isAsleep = ({ state, wanted, leaving, problem, renewing, awaySince, queued }: MachineRecord): boolean =>
  state === "cold" &&
  wanted === "cold" &&
  leaving === null &&
  problem === null &&
  renewing === null &&
  awaySince === null &&
  (queued === null || queued.refused !== null);

const isFree = ({ record, isSpared }: Sleeping): boolean => isAsleep(record) && !record.kept && !isSpared;

/** Those that may go, the first one first: the longest unused, and behind all others those with work that is only there. */
export const inTurn = (all: ReadonlyArray<Sleeping>): ReadonlyArray<Sleeping> =>
  all
    .filter((one) => isFree(one) && !isUnsafe(one))
    .toSorted(
      (one, other) =>
        Number(hasOwnWork(one.record)) - Number(hasOwnWork(other.record)) ||
        one.record.lastActiveAt - other.record.lastActiveAt,
    );

const NOTHING_LEFT =
  "The other sandboxes there are awake, kept for good, or needed soon. Delete some that you no longer need, or free up space on the server";

const wouldLose = (count: number) =>
  `${Plural.count(count, "sandbox", "sandboxes")} there would lose work: changes or commits that are nowhere else, in folders that an archive doesn't keep, or repositories that Loft couldn't check. Push that work, delete sandboxes that you no longer need, or free up space on the server`;

interface Now {
  readonly provider: ProviderId;
  readonly now: number;
  readonly free: number;
  /** Free room where a sleeping one wakes. Same as `free` when both are on one drive. */
  readonly toWake?: number;
  readonly marks: { readonly below: number; readonly until: number };
  /** What was done until now, if there was ever anything to do. */
  readonly room: MakingRoom | undefined;
  /** All that the provider made. */
  readonly records: ReadonlyArray<MachineRecord>;
  readonly sleeping: ReadonlyArray<Sleeping>;
}

export interface Next {
  /** What is known from now on; nothing if that is what was known before. */
  readonly room?: MakingRoom;
  /** What is to be archived now. */
  readonly archive?: EnvironmentId;
}

/** One could not be archived, and is left out from now on. */
export const withFailure = (room: MakingRoom, id: EnvironmentId, failure: string): MakingRoom => ({
  ...room,
  failed: [...room.failed, id],
  failures: room.failures + 1,
  failure,
});

/**
 * What to do next to have room: one machine after another goes into the archive, from when less is free than the lower mark
 * until as much is as the upper one says. It is nothing for as long as one is on its way, or until it is known what the last
 * one has brought.
 */
export function nextForRoom({ provider, now, free, toWake = free, marks, room, records, sleeping }: Now): Next {
  const isOpen = room !== undefined && room.until === null;
  if (isOpen && room.going !== null) {
    const { id, bytes } = room.going;
    const record = records.find((one) => one.id === id);
    if (record?.wanted === "archived" && (record.state !== "archived" || record.leaving !== null)) {
      return {};
    }
    // Somebody may have come back to it, or deleted it.
    const isArchived = record?.state === "archived";
    const { tried } = room;
    return {
      room: {
        ...room,
        going: null,
        endedAt: now,
        ...(isArchived
          ? {
              archived: room.archived + 1,
              bytes: room.bytes + bytes,
              tried: { ...tried, archived: tried.archived + 1, bytes: tried.bytes + bytes },
              failures: 0,
            }
          : {}),
      },
    };
  }
  if (isOpen && now - room.endedAt < KNOWN_LATE) {
    return {};
  }
  if (isOpen && free >= marks.until) {
    return { room: { ...room, until: now, stuck: null } };
  }
  if (!isOpen && free >= marks.below) {
    return {};
  }
  const afresh = { free, archived: 0, bytes: 0 };
  const known: MakingRoom = isOpen
    ? room
    : {
        provider,
        since: now,
        until: null,
        archived: 0,
        bytes: 0,
        stuck: null,
        going: null,
        endedAt: 0,
        tried: afresh,
        failed: [],
        failures: 0,
        failure: null,
        toldAt: null,
      };
  const again = known.stuck?.again ?? null;
  if (again !== null && again > now) {
    return {};
  }
  const { failures }: Pick<MakingRoom, "failures"> = again === null ? known : { failures: 0 };
  // One that turned out to have work is left out for that, and not as it failed.
  const failed =
    again === null ? known.failed.filter((id) => !sleeping.some((one) => one.record.id === id && isUnsafe(one))) : [];
  const tried = again === null ? known.tried : afresh;
  const stop = (why: Stuck["why"], detail: string | null, wait: number | null, unsaved = 0): Next => {
    const { stuck } = known;
    return isOpen && stuck?.why === why && stuck.detail === detail && wait === null
      ? {}
      : {
          room: {
            ...known,
            tried: afresh,
            failed,
            failures,
            stuck: {
              why,
              detail,
              at: stuck?.why === why ? stuck.at : now,
              again: wait === null ? null : now + wait,
              ...(unsaved === 0 ? {} : { unsaved }),
            },
          },
        };
  };
  if (failures >= FAILURES) {
    return stop("failed", known.failure, AFTER_FAILURES);
  }
  if (tried.archived >= FEW && free - tried.free < tried.bytes * HELPS) {
    return stop("vain", null, AFTER_VAIN);
  }
  // Two would need the room for both. What failed is tried again for ever, and `roomKeeper.ts` has those sleep on that sleep.
  if (records.some((one) => one.wanted === "archived" && one.state !== "archived" && one.problem === null)) {
    return isOpen ? {} : { room: known };
  }
  const all = inTurn(sleeping).filter(({ record }) => !failed.includes(record.id));
  const next = all.find(({ bytes }) => fits(bytes, toWake));
  if (next === undefined) {
    if (free >= marks.below) {
      return { room: { ...known, until: now, stuck: null } };
    }
    if (failed.length > 0) {
      return stop("failed", known.failure, AFTER_FAILURES);
    }
    const unsaved = sleeping.filter((one) => isFree(one) && isUnsafe(one)).length;
    if (all.length === 0 && unsaved > 0) {
      return stop("nothing", wouldLose(unsaved), null, unsaved);
    }
    const [smallest] = all.toSorted((one, other) => one.bytes - other.bytes);
    return stop(
      "nothing",
      smallest === undefined
        ? NOTHING_LEFT
        : `To archive a sandbox, Loft has to wake it, and even the smallest one left, ${smallest.record.name}, needs ${roomText(smallest.bytes + SPARE)} for that. Free up space on the server, or delete sandboxes that you no longer need`,
      null,
    );
  }
  const { record, bytes } = next;
  return {
    archive: record.id,
    room: {
      ...known,
      failed,
      failures,
      tried: tried.archived === 0 || tried.archived >= FEW ? afresh : tried,
      stuck: null,
      going: { id: record.id, bytes },
    },
  };
}

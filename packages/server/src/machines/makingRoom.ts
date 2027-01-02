import { roomText } from "@loft/domain/Vitals";
import * as Plural from "@loft/utils/Plural";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Duration from "effect/Duration";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { Stuck } from "@loft/domain/Room";
import type { ProviderId } from "@loft/domain/Template";

import type { LeftCheckout } from "../environments/LeftCheckout.ts";
import type { MachineRecord } from "../environments/MachineStore.ts";
import { idle } from "../environments/MakingRoom.ts";
import type { MakingRoom } from "../environments/MakingRoom.ts";
import { phase } from "./machinePhase.ts";
import { hasWork } from "./leftCheckouts.ts";

/** What else is written there meanwhile, by machines that are awake or by others. */
const SPARE = 5 * 1024 ** 3;
/** Some file systems know only later that there is room again, such as ZFS. */
const KNOWN_LATE = Duration.toMillis("1 minute");
/** After so many it is looked at whether that has helped. */
const FEW = 3;
/** At least that part of what they took has to be free by then. */
const HELPS = 1 / 4;
const AFTER_VAIN = Duration.toMillis("1 hour");
/** One may be broken by itself. With the second one it is something else, such as the storage. */
const FAILURES = 2;
const AFTER_FAILURES = Duration.toMillis("1 hour");

/** One that sleeps, and how much room it takes. */
export interface Sleeping {
  readonly record: MachineRecord;
  readonly bytes: number;
  /** How much it needs beside that to wake. Its file may be compressed. */
  readonly needs: number;
  /** Its time is over, so it is to be archived whether there is room or not. */
  readonly isDue: boolean;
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

const isFree = ({ record, isSpared }: Sleeping): boolean => phase(record).asleep && !record.kept && !isSpared;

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
  /** What all sandboxes take of the drive that `free` is of. */
  readonly taken: number;
  readonly marks: { readonly below: number; readonly until: number };
  /** What was done until now, if there was ever anything to do. */
  readonly room: MakingRoom | undefined;
  /** All that the provider made. */
  readonly records: ReadonlyArray<MachineRecord>;
  readonly sleeping: ReadonlyArray<Sleeping>;
}

/** One could not be archived, and others go before it from now on. */
export const withFailure = (room: MakingRoom, id: EnvironmentId, failure: string): MakingRoom => ({
  ...room,
  failed: [...room.failed, id],
  failures: room.failures + 1,
  failure,
});

/** Nothing returned means no change. Only a new choice returns a machine in `going`. */
export function nextForRoom(input: Now): MakingRoom | undefined {
  const { provider, now, free, toWake = free, taken, marks, room, records, sleeping } = input;
  const open = room?._tag === "Idle" ? undefined : room;
  if (open?.going) {
    const { id, bytes } = open.going;
    const record = records.find((one) => one.id === id);
    if (record?.wanted === "archived" && !phase(record).settled) {
      return undefined;
    }

    const ended = { ...open, going: null, endedAt: now };
    // Somebody may have come back to it, or deleted it.
    if (record?.state !== "archived") {
      return ended;
    }
    const { tried } = open;
    return {
      ...ended,
      archived: open.archived + 1,
      bytes: open.bytes + bytes,
      tried: { ...tried, archived: tried.archived + 1, bytes: tried.bytes + bytes },
      failures: 0,
    };
  }
  if (open && now - open.endedAt < KNOWN_LATE) {
    return undefined;
  }
  if (free >= (open ? marks.until : marks.below)) {
    return open && idle(open, now);
  }

  const afresh = { free, taken, archived: 0, bytes: 0 };
  const known: MakingRoom = open ?? {
    _tag: "Archiving",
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
  const { stuck } = known;
  const again = stuck?.again ?? null;
  const isPaused = again !== null && again > now;
  if (isPaused && stuck?.why === "failed") {
    return undefined;
  }

  // Those whose time is over would go anyway. Nothing else is archived in vain.
  const eligible = inTurn(sleeping).filter(({ isDue }) => isDue || !isPaused);
  const isAgain = again !== null && !isPaused;
  const failures = isAgain && stuck?.why === "failed" ? 0 : known.failures;
  // What failed is tried again behind all others, or a few that are broken would keep those from it for ever.
  const untried = eligible.filter(({ record }) => !known.failed.includes(record.id));
  const startsOver = failures === 0 && !untried.some(({ needs }) => fits(needs, toWake));
  const all = startsOver ? eligible : untried;
  const failed = startsOver
    ? []
    : // One that turned out to have work is left out for that, not as a failure.
      known.failed.filter((id) => !sleeping.some((one) => one.record.id === id && isUnsafe(one)));
  const tried = isAgain ? afresh : known.tried;
  const stop = (why: Stuck["why"], detail: string | null, wait: number | null, unsaved = 0): MakingRoom | undefined => {
    if (stuck?.why === why && stuck.detail === detail && wait === null) {
      return undefined;
    }
    return {
      ...known,
      _tag: "Stuck",
      going: null,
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
    };
  };
  if (failures >= FAILURES) {
    return stop("failed", known.failure, AFTER_FAILURES);
  }
  // What others take since then, as they go to sleep or are worked in, was made free as well.
  const grown = Math.max(0, taken - (tried.taken - tried.bytes));
  if (!isPaused && tried.archived >= FEW && free - tried.free + grown < tried.bytes * HELPS) {
    return stop("vain", null, AFTER_VAIN);
  }
  // Two would need the room for both. What failed is tried again for ever, and `roomKeeper.ts` has those sleep on that sleep.
  if (records.some((one) => phase(one).archiving)) {
    return open ? undefined : known;
  }
  const next = all.find(({ needs }) => fits(needs, toWake));
  if (next === undefined) {
    if (isPaused) {
      return undefined;
    }
    if (free >= marks.below) {
      return idle(known, now);
    }
    if (failed.length > 0) {
      return stop("failed", known.failure, AFTER_FAILURES);
    }
    const unsaved = sleeping.filter((one) => isFree(one) && isUnsafe(one)).length;
    if (all.length === 0 && unsaved > 0) {
      return stop("nothing", wouldLose(unsaved), null, unsaved);
    }
    const [smallest] = all.toSorted((one, other) => one.needs - other.needs);
    return stop(
      "nothing",
      smallest === undefined
        ? NOTHING_LEFT
        : `To archive a sandbox, Loft has to wake it, and even the smallest one left, ${smallest.record.name}, needs ${roomText(smallest.needs + SPARE)} for that. Free up space on the server, or delete sandboxes that you no longer need`,
      null,
    );
  }
  const { record, bytes } = next;
  const going = { id: record.id, bytes };
  if (isPaused && known._tag === "Stuck") {
    return { ...known, going };
  }
  return {
    ...known,
    _tag: "Archiving",
    failed,
    failures,
    tried: tried.archived === 0 || tried.archived >= FEW ? afresh : tried,
    stuck: null,
    going,
  };
}

import type { Environment, Visit } from "@loft/domain/Environment";
import { digestOf, pinnedTo, shownImage } from "@loft/domain/Image";
import type * as Machine from "@loft/domain/Machine";
import { pluginOf, USUAL_DISK_GB } from "@loft/domain/Template";
import type { MachineSpec } from "@loft/domain/Template";
import type { SpecPart } from "@loft/domain/templateUpdate";

import { wakeTime } from "@loft/utils/wallClock";

const DAY = 24 * 3_600_000;

export type MachineTone = "awake" | "asleep" | "moving" | "trouble" | "away";

/** Whether it can be worked with now. */
export const isAwake = ({ state, wanted, isAway }: Pick<Machine.Machine, "state" | "wanted" | "isAway">): boolean =>
  state === "hot" && wanted === "hot" && !isAway;

/** Whether a person can wake it now. */
export const canWake = (machine: Machine.Machine): boolean => {
  const { tone } = machineState(machine);
  return (
    !isAwake(machine) &&
    tone !== "moving" &&
    tone !== "away" &&
    machine.state !== "lost" &&
    // Also while that is in trouble.
    machine.wanted !== "deleted"
  );
};

/** Whether it can go into the archive now. */
export const canArchive = (machine: Pick<Machine.Machine, "state" | "wanted" | "isAway">): boolean =>
  isAwake(machine) || (machine.state === "cold" && machine.wanted === "cold" && !machine.isAway);

/** Whether one whose template has changed can be brought to that now. */
export const canUpdate = ({
  state,
  wanted,
  isAway,
  isRenewing,
}: Pick<Machine.Machine, "state" | "wanted" | "isAway" | "isRenewing">): boolean =>
  !isAway && isRenewing !== true && wanted !== "deleted" && state !== "lost";

const WAITING: Readonly<Record<Machine.QueuedTo, string>> = {
  cold: "Waiting to go to sleep",
  archived: "Waiting to be archived",
  deleted: "Waiting to be deleted",
  renewed: "Waiting for its update",
};
const REFUSED: Readonly<Record<Machine.QueuedTo, string>> = {
  cold: "Not put to sleep",
  archived: "Not archived",
  deleted: "Not deleted",
  renewed: "Not updated",
};
/** What a person asked of it with others: that it waits for its turn, or why it was not done. */
export function describeQueued({ queued }: Pick<Machine.Machine, "queued">): {
  readonly waiting: string;
  readonly refused: string;
} {
  if (queued === undefined) {
    return { waiting: "", refused: "" };
  }
  return queued.refused === null
    ? { waiting: WAITING[queued.to], refused: "" }
    : { waiting: "", refused: `${REFUSED[queued.to]}: ${queued.refused}` };
}

/** What a person can do to it now, of what can be done to one at all. */
export function waysWith(machine: Machine.Machine, now: number) {
  const { state, wanted, isAway, problem, keepsPrograms, kept, heldUntil } = machine;
  const awake = isAwake(machine);
  const isAgain = problem !== null && (state === "requested" || state === "lost");
  return {
    wake:
      !awake && !isAway && wanted !== "deleted" && (state === wanted || problem !== null)
        ? { label: isAgain ? (state === "lost" ? "Replace with an empty one" : "Try again") : "Wake up", isAgain }
        : undefined,
    /** With what becomes of its programs. */
    sleep: awake ? (keepsPrograms ? "Programs continue later" : "Programs stop") : undefined,
    canHold: awake,
    isHeld: heldUntil !== null && heldUntil > now,
    canTerminal:
      !isAway &&
      state !== "archived" &&
      state !== "deleted" &&
      state !== "lost" &&
      wanted !== "archived" &&
      wanted !== "deleted" &&
      !(state === "requested" && problem !== null),
    canArchive: canArchive(machine),
    canKeep: !kept,
    canDelete: wanted !== "deleted",
  };
}

/** What an environment that Loft made does now, in a word or two. */
export function machineState({
  state,
  wanted,
  isAway,
  isOff,
  isRenewing,
  problem,
}: Pick<Machine.Machine, "state" | "wanted" | "isAway" | "isOff" | "isRenewing" | "problem">): {
  readonly word: string;
  readonly tone: MachineTone;
} {
  if (isAway) {
    return { word: isOff === true ? "Turned off" : "Unavailable", tone: "away" };
  }
  if (state === "lost") {
    return { word: "Lost", tone: "trouble" };
  }
  if (problem !== null) {
    return { word: state === "requested" ? "Not created" : "Problem", tone: "trouble" };
  }
  if (isRenewing === true) {
    return { word: "Updating", tone: "moving" };
  }
  if (state !== wanted) {
    const word = {
      hot: state === "requested" ? "Creating" : state === "archived" ? "Restoring" : "Waking up",
      cold: "Going to sleep",
      archived: "Archiving",
      deleted: "Deleting",
    }[wanted];
    return { word, tone: "moving" };
  }
  return state === "hot"
    ? { word: "Awake", tone: "awake" }
    : { word: state === "archived" ? "Archived" : "Asleep", tone: "asleep" };
}

/** What to say of files in conversations that are only in an environment, before it is removed. */
export const linksGo = (count: number | undefined): string =>
  count === undefined
    ? " Files in threads that exist only there can no longer be opened."
    : count === 0
      ? ""
      : ` ${count === 1 ? "A file" : `${count} files`} in threads can only be opened while it exists.`;

const listed = (folders: ReadonlyArray<string>) => folders.join(", ");
const decimals = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
/** `37 GB`, of bytes. */
export const sizeText = (size: number) =>
  size < 1024 ** 3
    ? `${decimals.format(Math.max(0.1, size / 1024 ** 2))} MB`
    : `${decimals.format(size / 1024 ** 3)} GB`;

/** What to know of it before anything is done to it: whether its programs live on, and what becomes of it. */
export function describeMachine(machine: Machine.Machine, now: number): string {
  const {
    state,
    wanted,
    isAway,
    whyAway,
    isOff = false,
    problem,
    keepsPrograms,
    spec,
    next,
    heldUntil,
    archive,
    isEarly = false,
  } = machine;
  if (isAway && whyAway !== undefined) {
    return `${whyAway}.`;
  }
  if (isAway) {
    const again = isOff ? "the provider is turned on again" : "the plugin is running again";
    const then =
      wanted === "deleted" ? `The sandbox will be deleted once ${again}` : `The sandbox stays as it is until then`;
    return isOff
      ? `Its sandbox provider is turned off. ${then}.`
      : `The plugin that manages it (${pluginOf(spec.provider)}) is off or not running. ${then}.`;
  }
  if (problem !== null) {
    return problem;
  }
  const when = next === null ? "" : wakeTime(next.at, now);
  switch (state) {
    case "hot": {
      if (wanted !== "hot" || next === null) {
        return keepsPrograms ? "Its programs continue after it sleeps." : "Its programs stop when it goes to sleep.";
      }
      const held = heldUntil !== null && heldUntil > now ? `Kept awake until ${wakeTime(heldUntil, now)}. ` : "";
      const after = next.state === "archived" ? "Will be archived" : "Goes to sleep";
      return `${held}${after} at ${when} if nothing is running. Its programs ${next.state === "cold" && keepsPrograms ? "continue when it wakes" : "stop then"}.`;
    }
    case "cold":
      return `${keepsPrograms ? "Its programs continue when it wakes." : "Its files are kept, but its programs have stopped."}${next === null ? "" : ` It will be archived ${when}, keeping only ${listed(spec.folders)}.`}`;
    case "archived":
      return `${isEarly ? "Archived to make room on its server. " : ""}Only ${listed(spec.folders)} is kept${archive === null ? "" : `, ${sizeText(archive.size)}`}.${next === null ? "" : ` It will be deleted ${when}.`}`;
    case "requested":
      return spec.setup === "" ? "Starting in a moment." : "Starting and running its setup script.";
    case "lost":
    case "deleted":
      return "";
  }
}

/** The same in a few words, for a row: what becomes of it next, or what is wrong. Its state stands beside it. */
export function nextOf(machine: Machine.Machine, now: number): string {
  const { state, wanted, isAway, problem, heldUntil, next, isEarly = false } = machine;
  if (isAway || problem !== null) {
    return describeMachine(machine, now);
  }
  if (state !== wanted) {
    return "";
  }
  if (state === "hot" && heldUntil !== null && heldUntil > now) {
    return `Kept awake until ${wakeTime(heldUntil, now)}`;
  }
  const early = isEarly ? "Archived to make room" : "";
  if (next === null) {
    return early;
  }
  const when = wakeTime(next.at, now);
  switch (next.state) {
    case "cold":
      return `Goes to sleep at ${when}`;
    case "archived":
      return state === "hot" ? `Will be archived at ${when}` : `Will be archived ${when}`;
    case "deleted":
      return [early, `Will be deleted ${when}`].filter((part) => part !== "").join(" · ");
  }
}

/** Who is in an environment by `loft ssh`: that keeps one awake that Loft made. */
export function describeVisits(
  visits: ReadonlyArray<Visit>,
  { id, target }: Pick<Environment, "id" | "target">,
): string {
  const names = [...new Set(visits.filter(({ environmentId }) => environmentId === id).map(({ access }) => access))];
  return names.length === 0
    ? ""
    : `${target._tag === "Made" ? "Kept awake by SSH" : "Open over SSH"} from ${names.map((name) => `“${name}”`).join(", ")}`;
}

/** Whether nothing of it is left by this time tomorrow, unless somebody does something. */
export const endsSoon = ({ next }: Pick<Machine.Machine, "next">, now: number): boolean =>
  next?.state === "deleted" && next.at - now < DAY;

export const describeSpec = ({ image, cpus, memoryMb, diskGb }: MachineSpec): string =>
  `${shownImage(image)} · ${cpus} CPU, ${decimals.format(memoryMb / 1024)} GB${diskGb === undefined ? "" : `, ${diskGb} GB disk`}`;

const inGigabytes = (memoryMb: number) => decimals.format(memoryMb / 1024);
/** What tells one from another at a glance: `2` and `4 GB`. */
export const sizeWords = ({ cpus, memoryMb }: Pick<MachineSpec, "cpus" | "memoryMb">) => ({
  cpus: String(cpus),
  memory: `${inGigabytes(memoryMb)} GB`,
});
/** A registry may give two builds the same tag, one after the other. */
const imageChange = (before: string, after: string) => {
  const isUnclear = shownImage(before) === shownImage(after);
  const [from, to] = [before, after].map((image) => {
    const digest = digestOf(image);
    return shownImage(isUnclear && digest !== undefined ? pinnedTo(image, digest) : image);
  });
  return `Image ${from} → ${to}`;
};
/** What becomes different of a part of it, in a few words. */
export function describePart(part: SpecPart, before: MachineSpec, after: MachineSpec): string {
  switch (part) {
    case "cpus":
      return `CPU ${before.cpus} → ${after.cpus}`;
    case "memoryMb":
      return `Memory ${inGigabytes(before.memoryMb)} → ${inGigabytes(after.memoryMb)} GB`;
    case "diskGb":
      return `Disk ${before.diskGb ?? USUAL_DISK_GB} → ${after.diskGb ?? USUAL_DISK_GB} GB`;
    case "image":
      return imageChange(before.image, after.image);
    case "folders":
      return `Folders to archive: ${listed(after.folders)}`;
    case "provider":
      return "Another sandbox provider";
    case "login":
      return "Another login for the image";
    case "setup":
      return "Another setup script";
    case "retention":
      return "Other times";
    case "copies":
      return "Another rule for files";
  }
}

import type { Computer } from "@loft/domain/Computer";
import { wakeTime } from "@loft/utils/wallClock";

type ComputerTone = "good" | "quiet" | "warning" | "bad";

/** How somebody's own computer does, in a word or two. */
export function computerState(
  { state, paused, trouble, seenAt }: Pick<Computer, "state" | "paused" | "trouble" | "seenAt">,
  now: number,
): { readonly word: string; readonly tone: ComputerTone } {
  if (state === "Left") {
    return { word: "Removed on the computer", tone: "bad" };
  }
  if (state === "Away") {
    return { word: `Offline since ${wakeTime(seenAt, now)}`, tone: "warning" };
  }
  if (trouble !== null) {
    return { word: "Problem", tone: "bad" };
  }
  return paused !== null ? { word: "Paused", tone: "quiet" } : { word: "Connected", tone: "good" };
}

/** What to know of one where nothing can begin now; nothing of one where it can. */
export function describeComputer({ state, paused, trouble }: Computer): string | undefined {
  if (state === "Left") {
    return "Loft Link was removed on the computer itself. You can connect it again as a new one.";
  }
  if (state === "Away") {
    return "The computer is asleep, off or offline. Agents continue when it's back.";
  }
  if (trouble !== null) {
    return trouble;
  }
  switch (paused) {
    case "loft":
      return "Agents can't start anything there. Running commands continue.";
    case "here":
      return "Paused on the computer itself. Resume it there.";
    case null:
      return undefined;
  }
}

/** In a word or two among others, that there is a newer Loft Link for one. */
export const updateWord = ({ state, update }: Pick<Computer, "state" | "update">): string =>
  update === null
    ? ""
    : !update.isAsked
      ? "Update available"
      : state === "Connected"
        ? "Updating"
        : "Updates when it's back";

/** What there is of a newer Loft Link for one; nothing if it has the newest. */
export function describeUpdate({ state, update }: Pick<Computer, "state" | "update">): string | undefined {
  if (update === null) {
    return undefined;
  }
  const { version, by, isAsked, problem } = update;
  if (isAsked) {
    return state === "Connected"
      ? `Updating to ${version}. Running commands continue.`
      : `${version} is installed when the computer is back, if that's within a day.`;
  }
  if (problem !== null) {
    return `Couldn't update to ${version}: ${problem}`;
  }
  return by === "Loft" ? `${version} is available.` : `${version} is available. Run this command on the computer.`;
}

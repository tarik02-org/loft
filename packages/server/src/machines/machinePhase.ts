import type { MachineChange, MachineRecord } from "../environments/MachineStore.ts";

/** Nothing is known to be in the way of what is wanted from now on. */
export const AFRESH = { problem: null, attempts: 0, tryAt: null } as const satisfies MachineChange;

/** It came to a new state. */
export const ARRIVED = { ...AFRESH, leaving: null, since: "now" } as const satisfies MachineChange;

/** The same row can be in flight, queued for later, and eligible for a retry. */
export function phase(record: MachineRecord) {
  const { state, wanted, leaving, renewing, queued, problem, awaySince, archivedEarly, kept } = record;
  const settled = state === wanted && leaving === null;
  const sleepingArchive = state === "cold" && wanted === "archived";
  const canStart = state === "hot" || state === "cold";
  const idle = settled && problem === null && renewing === null && awaySince === null;
  const from = leaving === "destroying" ? "archived" : state === "hot" ? "cold" : "hot";

  return {
    settled,
    canStart,
    wakeResolved: (settled && state === "hot") || problem !== null || (wanted !== "hot" && renewing === null),
    pending: !settled && (state !== "lost" || wanted === "hot" || wanted === "deleted"),
    sleepingArchive,
    archiving: wanted === "archived" && state !== "archived" && problem === null,
    retryingArchive: sleepingArchive && !kept && problem !== null && leaving !== "destroying" && renewing === null,
    asleep: idle && state === "cold" && queued?.refused !== null,
    early: state === "archived" && archivedEarly,
    // While leaving, still show the journey if somebody changed their mind.
    shown: leaving !== null && state === wanted ? from : state,
  } as const;
}

/** An explicit request replaces a queued one. A renewal already underway can wake in its new template. */
export function transition(
  record: MachineRecord,
  to: MachineRecord["wanted"],
  more: MachineChange = {},
): MachineChange | undefined {
  const { wanted, renewing, problem, queued } = record;
  if (to === "deleted") {
    return { ...AFRESH, wanted: to, queued: null };
  }
  if (wanted === "deleted") {
    return undefined;
  }
  if (to === "hot" && renewing !== null && problem === null) {
    return { ...more, renewing: { ...renewing, wakes: true } };
  }
  const change = { ...more, ...AFRESH, wanted: to, renewing: null, queued: null };
  if (to !== "hot") {
    return phase(record).canStart ? { ...change, heldUntil: null } : undefined;
  }
  return {
    ...change,
    lastActiveAt: "now",
    queued: queued?.refused === null ? { ...queued, refused: "It was woken before its turn came" } : null,
  };
}

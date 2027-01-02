import type { Failover } from "@loft/domain/Settings";
import type { FailureKind } from "@loft/domain/Thread";

/** A provider that still refuses after so many waits in a row is not waited for any longer. */
export const MOST_WAITS = 10;

const MINUTE = 60_000;
/** A pause helps with these. A refused key needs the person, and a wrong request stays wrong. */
const PASSES: ReadonlySet<FailureKind> = new Set<FailureKind>(["rate_limit", "quota", "overloaded"]);

interface Failed {
  readonly reason: FailureKind;
  /** How long its model is paused yet, in milliseconds; 0 while another thread tries it. */
  readonly left: number;
  /** How often this thread has waited since its model last answered. */
  readonly waits: number;
  readonly hasBackup: boolean;
  readonly settings: Pick<Required<Failover>, "waitMinutes" | "switchAfterWait">;
}

/** What comes of a model that cannot answer now: it is waited for, a backup takes over, or the turn ends. */
export const afterFailure = ({
  reason,
  left,
  waits,
  hasBackup,
  settings: { waitMinutes, switchAfterWait },
}: Failed): "wait" | "switch" | "end" => {
  const otherwise = hasBackup ? "switch" : "end";
  if (!PASSES.has(reason) || waits >= MOST_WAITS) {
    return otherwise;
  }
  if (!hasBackup) {
    return "wait";
  }
  // Another thread tries the model just now, which soon says more than any time does.
  if (waits > 0 && left > 0) {
    return switchAfterWait ? "switch" : "wait";
  }
  return waits > 0 || (waitMinutes > 0 && left <= waitMinutes * MINUTE) ? "wait" : "switch";
};

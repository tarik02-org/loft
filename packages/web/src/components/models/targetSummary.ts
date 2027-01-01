import { fallbackOf } from "@loft/domain/Profile";
import type { Profile } from "@loft/domain/Profile";

export const targetSummary = (profile: Profile) => {
  const { targets, strategy } = fallbackOf(profile);
  const count = 1 + targets.length;
  return count === 1 ? "" : `${strategy === "balance" ? "Load balance" : "Failover"} · ${count} targets`;
};

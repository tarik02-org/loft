import { targetsOf } from "@loft/domain/Profile";
import type { Profile } from "@loft/domain/Profile";

export const targetSummary = (profile: Profile) => {
  const count = 1 + targetsOf(profile).length;
  return count === 1 ? "" : `${profile.strategy === "balance" ? "Load balance" : "Failover"} · ${count} targets`;
};

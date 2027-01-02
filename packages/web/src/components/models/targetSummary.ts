import { fallbackOf } from "@loft/domain/Profile";
import type { Profile } from "@loft/domain/Profile";

const STRATEGIES: Readonly<Record<NonNullable<Profile["strategy"]>, string>> = {
  failover: "Failover",
  balance: "Load balance",
  mostLeft: "By limits",
};

export const targetSummary = (profile: Profile) => {
  const { targets, strategy } = fallbackOf(profile);
  const count = 1 + targets.length;
  return count === 1 ? "" : `${STRATEGIES[strategy]} · ${count} targets`;
};

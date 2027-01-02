import type { FailureKind } from "@loft/domain/Thread";

const REASONS: Partial<Record<FailureKind, string>> = {
  transient: "Temporary failure",
  rate_limit: "Rate limit reached",
  quota: "Quota used up",
  overloaded: "Provider overloaded",
  auth: "Sign-in failed",
};

/** Why a model cannot answer now. */
export const failureInWords = (reason: FailureKind): string => REASONS[reason] ?? "Provider unavailable";

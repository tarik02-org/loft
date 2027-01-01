import { hasNothingLeft, nothingLeft } from "@loft/domain/providerWords";
import type * as Thread from "@loft/domain/Thread";
import { providerFailure } from "@loft/engine/Engine";

import type { Trouble } from "./api.ts";

const AUTH = "provider.auth";
const LIMIT = "provider.rate-limit";

const KINDS = new Map<string, Thread.FailureKind>([
  [AUTH, "auth"],
  [LIMIT, "rate_limit"],
  ["provider.transport", "transient"],
  ["provider.context-overflow", "context_length"],
  ["aborted", "cancelled"],
  ["tool", "tool"],
]);

/** Why a turn failed, for a person. `now` is when that was. */
export const failureOf = (trouble: Trouble | undefined, host: string, now: number) => {
  if (trouble === undefined) {
    return { reason: "The agent broke." };
  }
  const { type, message, retryAfterMs } = trouble;
  const failure = providerFailure(message, trouble.status, KINDS.get(type));
  const details =
    retryAfterMs === undefined || retryAfterMs < 0
      ? failure
      : {
          ...failure,
          retryAfter: retryAfterMs,
          ...(failure.failureKind === "rate_limit" ? { limit: { resetsAt: now + retryAfterMs } } : {}),
        };
  if (failure.failureKind === "auth") {
    return {
      reason: `The service does not accept the sign-in of OpenCode on ${host}. How to sign in is in Settings, under Providers.`,
      ...details,
    };
  }
  if (failure.failureKind === "rate_limit") {
    return {
      reason: `The limit of the account is reached: ${message}`,
      ...details,
    };
  }
  if (type === "provider.transport") {
    return { reason: `The service can't be reached: ${message}`, ...details };
  }
  return { reason: hasNothingLeft(message) ? nothingLeft(message) : `The service refused: ${message}`, ...details };
};

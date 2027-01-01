import { accountLimitReached, AGENT_BROKE, serviceRefused, signInRefused } from "@loft/plugin/server/HarnessSessions";
import type * as Thread from "@loft/domain/Thread";
import { providerFailure } from "@loft/engine/Engine";

import type { Trouble } from "./api.ts";

const AUTH = "provider.auth";
const LIMIT = "provider.rate-limit";
const FREE = "provider.free-limit";

const KINDS = new Map<string, Thread.FailureKind>([
  [AUTH, "auth"],
  [LIMIT, "rate_limit"],
  [FREE, "rate_limit"],
  ["provider.transport", "transient"],
  ["provider.context-overflow", "context_length"],
  ["aborted", "cancelled"],
  ["tool", "tool"],
]);

/** Why a turn failed, for a person. `now` is when that was. */
export const failureOf = (trouble: Trouble | undefined, host: string, now: number) => {
  if (trouble === undefined) {
    return { reason: AGENT_BROKE };
  }
  const { type, message, retryAfterMs } = trouble;
  const failure = providerFailure(message, trouble.status, KINDS.get(type));
  const retryAfter = retryAfterMs === undefined || retryAfterMs < 0 ? undefined : retryAfterMs;
  const details = retryAfter === undefined ? failure : { ...failure, retryAfter };
  if (failure.failureKind === "auth") {
    return { ...signInRefused("The service", "OpenCode", host), ...details };
  }
  // Console deliberately varies the free tier's Retry-After. It is not a reset time.
  if (type === FREE) {
    return { reason: message, ...details };
  }
  if (failure.failureKind === "rate_limit") {
    return { ...accountLimitReached(message, retryAfter === undefined ? undefined : now + retryAfter), ...details };
  }
  if (type === "provider.transport") {
    return { reason: `The service can't be reached: ${message}`, ...details };
  }
  return { ...serviceRefused(message, "The service refused", false), ...details };
};

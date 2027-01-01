import { accountLimitReached, AGENT_BROKE, serviceRefused, signInRefused } from "@loft/plugin/server/HarnessSessions";

import type { Trouble } from "./api.ts";

const AUTH = "provider.auth";
const LIMIT = "provider.rate-limit";

/** Why a turn failed, for a person. `now` is when that was. */
export const failureOf = (trouble: Trouble | undefined, host: string, now: number) => {
  if (trouble === undefined) {
    return { reason: AGENT_BROKE };
  }
  const { type, status, message, retryAfterMs } = trouble;
  if (type === AUTH) {
    return signInRefused("The service", "OpenCode", host);
  }
  if (type === LIMIT) {
    return accountLimitReached(message, retryAfterMs === undefined ? undefined : now + retryAfterMs);
  }
  if (type === "provider.transport") {
    return { reason: `The service can't be reached: ${message}`, isUnable: true } as const;
  }
  return serviceRefused(message, "The service refused", status === 402 || (status !== undefined && status >= 500));
};

import { hasNothingLeft, nothingLeft } from "@loft/domain/providerWords";

import type { Trouble } from "./api.ts";

const AUTH = "provider.auth";
const LIMIT = "provider.rate-limit";
/** Those that say of the service that it cannot now, and not of what it was asked. */
const isUnable = ({ type, status, message }: Trouble): boolean =>
  type === AUTH ||
  type === LIMIT ||
  type === "provider.transport" ||
  status === 402 ||
  (status !== undefined && status >= 500) ||
  hasNothingLeft(message);

/** Why a turn failed, for a person. `now` is when that was. */
export const failureOf = (trouble: Trouble | undefined, host: string, now: number) => {
  if (trouble === undefined) {
    return { reason: "The agent broke." };
  }
  const { type, message, retryAfterMs } = trouble;
  const unable = isUnable(trouble) ? ({ isUnable: true } as const) : {};
  if (type === AUTH) {
    return {
      reason: `The service does not accept the sign-in of OpenCode on ${host}. How to sign in is in Settings, under Providers.`,
      ...unable,
    };
  }
  if (type === LIMIT) {
    return {
      reason: `The limit of the account is reached: ${message}`,
      ...unable,
      ...(retryAfterMs === undefined ? {} : { limit: { resetsAt: now + retryAfterMs } }),
    };
  }
  if (type === "provider.transport") {
    return { reason: `The service can't be reached: ${message}`, ...unable };
  }
  return { reason: hasNothingLeft(message) ? nothingLeft(message) : `The service refused: ${message}`, ...unable };
};

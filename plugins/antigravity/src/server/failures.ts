import { hasNothingLeft, nothingLeft } from "@loft/domain/providerWords";
import { providerFailure } from "@loft/engine/Engine";

/** It tells what went wrong as a word of the agent, and says that the turn has ended well. */
const TROUBLE = /^\n⚠ (?<said>.*)$/s;
const SERVICE = /Error (?<status>\d{3}), Message: (?<message>.*?), Status: \w*/s;
/** Among the details, where the service says when it goes on. */
const RETRY = /retryDelay:(?<seconds>\d+(?:\.\d+)?)s/;

/** What went wrong, if a word of the agent is that. */
export const troubleIn = (text: string): string | undefined => TROUBLE.exec(text)?.groups?.["said"]?.trim();

/** Why a turn failed, for a person. `now` is when that was. */
export const failureOf = (trouble: string, host: string, now: number) => {
  const { status = "", message = trouble } = SERVICE.exec(trouble)?.groups ?? {};
  const code = status === "" ? undefined : Number(status);
  const failure = providerFailure(message, code);
  const seconds = RETRY.exec(trouble)?.groups?.["seconds"];
  if (failure.failureKind === "auth") {
    return {
      reason: `Google does not accept the sign-in of Antigravity on ${host}. How to sign in is in Settings, under Providers.`,
      ...failure,
    } as const;
  }
  if (failure.failureKind === "rate_limit") {
    const retryAfter = Number(seconds) * 1000;
    return {
      reason: `The limit of the account is reached: ${message}`,
      ...failure,
      ...(Number.isFinite(retryAfter) ? { retryAfter, limit: { resetsAt: now + retryAfter } } : {}),
    } as const;
  }
  const reason = hasNothingLeft(message) ? nothingLeft(message) : `Antigravity did not answer: ${message}`;
  return { reason, ...failure };
};

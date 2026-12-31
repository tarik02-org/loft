import { hasNothingLeft, nothingLeft } from "@loft/domain/providerWords";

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
  const code = Number(status);
  const seconds = RETRY.exec(trouble)?.groups?.["seconds"];
  if (code === 401 || code === 403) {
    return {
      reason: `Google does not accept the sign-in of Antigravity on ${host}. How to sign in is in Settings, under Providers.`,
      isUnable: true,
    } as const;
  }
  if (code === 429) {
    return {
      reason: `The limit of the account is reached: ${message}`,
      isUnable: true,
      ...(seconds === undefined ? {} : { limit: { resetsAt: now + Number(seconds) * 1000 } }),
    } as const;
  }
  const reason = hasNothingLeft(message) ? nothingLeft(message) : `Antigravity did not answer: ${message}`;
  return { reason, ...(code >= 500 || hasNothingLeft(message) ? ({ isUnable: true } as const) : {}) };
};

import { accountLimitReached, serviceRefused, signInRefused } from "@loft/plugin/server/HarnessSessions";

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
    return signInRefused("Google", "Antigravity", host);
  }
  if (code === 429) {
    return accountLimitReached(message, seconds === undefined ? undefined : now + Number(seconds) * 1000);
  }
  return serviceRefused(message, "Antigravity did not answer", code >= 500);
};

import { accountLimitReached, serviceRefused, signInRefused } from "@loft/plugin/server/HarnessSessions";
import { providerFailure } from "@loft/engine/Engine";

/** It tells what went wrong as a word of the agent, and says that the turn has ended well. */
const TROUBLE = /^\n⚠ (?<said>.*)$/s;
const SERVICE = /Error (?<status>\d{3}), Message: (?<message>.*?), Status: \w*/s;
/** Among the details, where the service says when it goes on. */
const RETRY = /retryDelay:(?<seconds>\d+(?:\.\d+)?)s/;

const RESET = /\bResets in (?=\d)(?:(?<hours>\d+)h)?(?:(?<minutes>\d+)m)?(?:(?<seconds>\d+)s)?\.?$/;

const resetSeconds = (message: string) => {
  const parts = RESET.exec(message)?.groups;
  if (parts === undefined) {
    return undefined;
  }
  const { hours = 0, minutes = 0, seconds = 0 } = parts;
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
};

/** What went wrong, if a word of the agent is that. */
export const troubleIn = (text: string): string | undefined => TROUBLE.exec(text)?.groups?.["said"]?.trim();

/** Why a turn failed, for a person. `now` is when that was. */
export const failureOf = (trouble: string, host: string, now: number) => {
  const { status = "", message = trouble } = SERVICE.exec(trouble)?.groups ?? {};
  const code = status === "" ? undefined : Number(status);
  const individual = message.startsWith("Individual quota reached.");
  const failure = providerFailure(message, code, individual ? "rate_limit" : undefined);
  if (failure.failureKind === "auth") {
    return { ...signInRefused("Google", "Antigravity", host), ...failure };
  }
  if (failure.failureKind === "rate_limit") {
    const seconds = RETRY.exec(trouble)?.groups?.["seconds"] ?? (individual ? resetSeconds(message) : undefined);
    const retryAfter = Number(seconds) * 1000;
    return {
      ...accountLimitReached(message, Number.isFinite(retryAfter) ? now + retryAfter : undefined),
      ...failure,
      ...(Number.isFinite(retryAfter) ? { retryAfter } : {}),
    };
  }
  return { ...serviceRefused(message, "Antigravity did not answer", false), ...failure };
};

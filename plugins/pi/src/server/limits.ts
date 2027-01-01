import { hasNothingLeft } from "@loft/domain/providerWords";
import type * as Thread from "@loft/domain/Thread";
import { providerFailure } from "@loft/engine/Engine";
import * as Duration from "effect/Duration";

/** How a provider answered a request, whatever it said then. */
export interface Answered {
  readonly status: number;
  /** Their names are in small letters. */
  readonly headers: Readonly<Record<string, string>>;
  /** When it did, in milliseconds since the epoch. */
  readonly at: number;
}

const SECOND = 1000;
/** What is further away is no time that a person waits for, but a number that means something else. */
const FURTHEST = Duration.toMillis("366 days");

/** Quotes are escaped where one service passes on what another one said. */
const field = (names: string, value: string) => new RegExp(String.raw`\\*"(?:${names})\\*"\s*:\s*\\*"?(${value})`, "i");
const NUMBER = String.raw`\d+(?:\.\d+)?`;
const DURATION = String.raw`(?:\d+h)?(?:\d+m(?!s))?(?:${NUMBER}m?s)?`;

const MOMENT = field("resets_at|x-ratelimit-reset", NUMBER);
const SECONDS_LEFT = field("resets_in_seconds", NUMBER);
const DELAY = field("retryDelay", DURATION);
const TRY_AGAIN = new RegExp(String.raw`\btry again in (${DURATION})`, "i");

/** `6m0s`, `1.5s` or `120ms`, in milliseconds. */
const lengthOf = (duration: string): number => {
  const {
    hours = 0,
    minutes = 0,
    count = 0,
    unit,
  } = /^(?:(?<hours>\d+)h)?(?:(?<minutes>\d+)m(?!s))?(?:(?<count>[\d.]+)(?<unit>m?s))?$/i.exec(duration)?.groups ?? {};
  const rest = Number(count) * (unit?.toLowerCase() === "ms" ? 1 : SECOND);
  return (Number(hours) * 60 + Number(minutes)) * 60 * SECOND + rest;
};

/** Services count from the epoch in seconds or in milliseconds, or from now on in seconds. */
const momentOf = (value: number, now: number): number =>
  value > 1e11 ? value : value > 1e9 ? value * SECOND : now + value * SECOND;

const inText = (text: string, now: number): ReadonlyArray<number> => {
  const read = (pattern: RegExp, moment: (value: string) => number) => {
    const value = pattern.exec(text)?.[1];
    return value === undefined || value === "" ? [] : [moment(value)];
  };
  return [
    ...read(MOMENT, (value) => momentOf(Number(value), now)),
    ...read(SECONDS_LEFT, (value) => now + Number(value) * SECOND),
    ...read(DELAY, (value) => now + lengthOf(value)),
    ...read(TRY_AGAIN, (value) => now + lengthOf(value)),
  ];
};

const inHeaders = (headers: Answered["headers"], now: number, isLimit: boolean): ReadonlyArray<number> => {
  const read = (name: string, moment: (value: string) => number) => {
    const value = headers[name];
    return value === undefined ? [] : [moment(value)];
  };
  const delays = [
    ...read("retry-after-ms", (value) => now + Number(value)),
    // A number of seconds, or a date.
    ...read("retry-after", (value) => (Number.isNaN(Number(value)) ? Date.parse(value) : now + Number(value) * SECOND)),
  ];
  if (!isLimit) {
    return delays;
  }
  return [
    ...read("anthropic-ratelimit-unified-reset", (value) => momentOf(Number(value), now)),
    ...delays,
    ...read("x-ratelimit-reset", (value) => momentOf(Number(value), now)),
  ];
};

/** The limit that an answer without content tells of; nothing if it is another error, or does not say until when. */
export const limitOf = (error: string, answered: Answered | undefined): Thread.Limit | undefined => {
  // No time gives an account credit.
  if (answered?.status !== 429 || hasNothingLeft(error)) {
    return undefined;
  }
  const { headers, at } = answered;
  // Its own words are about this limit, while headers may be about any.
  const resetsAt = [...inText(error, at), ...inHeaders(headers, at, true)].find(
    (moment) => moment > at && moment < at + FURTHEST,
  );
  return resetsAt === undefined ? undefined : { resetsAt: Math.round(resetsAt) };
};

/** No response at all means the provider was unreachable, unless the error itself says otherwise. */
export const failureOf = (error: string, answered: Answered | undefined) => {
  const failure = providerFailure(error, answered?.status);
  if (answered === undefined) {
    return failure.failureKind === undefined ? ({ failureKind: "transient", isUnable: true } as const) : failure;
  }
  if (failure.failureKind === "overloaded" || failure.failureKind === "transient") {
    const { headers, at } = answered;
    const retryAt = inHeaders(headers, at, false).find((moment) => moment > at && moment < at + FURTHEST);
    return retryAt === undefined ? failure : { ...failure, retryAfter: Math.round(retryAt - at) };
  }
  const limit = limitOf(error, answered);
  if (limit !== undefined) {
    return { ...failure, limit, retryAfter: limit.resetsAt - answered.at };
  }
  return failure;
};

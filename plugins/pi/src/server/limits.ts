import * as Duration from "effect/Duration";
import { hasNothingLeft } from "@loft/domain/providerWords";
import type * as Thread from "@loft/domain/Thread";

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

const inHeaders = (headers: Answered["headers"], now: number): ReadonlyArray<number> => {
  const read = (name: string, moment: (value: string) => number) => {
    const value = headers[name];
    return value === undefined ? [] : [moment(value)];
  };
  return [
    ...read("anthropic-ratelimit-unified-reset", (value) => momentOf(Number(value), now)),
    ...read("retry-after-ms", (value) => now + Number(value)),
    // A number of seconds, or a date.
    ...read("retry-after", (value) => (Number.isNaN(Number(value)) ? Date.parse(value) : now + Number(value) * SECOND)),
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
  const resetsAt = [...inText(error, at), ...inHeaders(headers, at)].find(
    (moment) => moment > at && moment < at + FURTHEST,
  );
  return resetsAt === undefined ? undefined : { resetsAt: Math.round(resetsAt) };
};

/** Refused, without credit, not let in, too slow, and too much. */
const UNABLE: ReadonlySet<number> = new Set([401, 402, 403, 408, 429]);
/** What a provider says that has begun to answer. */
const BREAKS_OFF = /overloaded_error|rate_limit_error|api_error|server_error/;

/** Whether an error says of the provider that it cannot now, and not of what it was asked. Without an answer it is away. */
export const isUnable = (error: string, answered: Answered | undefined): boolean =>
  answered === undefined ||
  UNABLE.has(answered.status) ||
  answered.status >= 500 ||
  BREAKS_OFF.test(error) ||
  hasNothingLeft(error);

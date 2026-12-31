import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { RepositoryFailed } from "./error.ts";

/** `git` ended with an error. */
export class GitExited extends Schema.TaggedError<GitExited>()("GitExited", {
  exitCode: Schema.Int,
  /** What it complained of, without secrets. */
  said: Schema.String,
  /** Whether it was ended as it fetched more than the limit. */
  outgrew: Schema.Boolean,
}) {}

/** It printed more than anyone wants to read. */
export class OutputTooLong extends Schema.TaggedError<OutputTooLong>()("OutputTooLong", {}) {}

const REASONS: ReadonlyArray<readonly [RepositoryFailed["reason"], RegExp]> = [
  ["Private", /could not read (?:Username|Password)/i],
  ["Refused", /Authentication failed|HTTP Basic: Access denied|The requested URL returned error: 40[13]/i],
  ["HostKeyChanged", /HOST IDENTIFICATION HAS CHANGED/],
];

const failureOf = (url: string, { said, outgrew }: GitExited): RepositoryFailed => {
  if (outgrew) {
    return new RepositoryFailed({ url, reason: "TooLarge", detail: null });
  }
  const reason = REASONS.find(([, pattern]) => pattern.test(said))?.[0];
  if (reason !== undefined) {
    return new RepositoryFailed({ url, reason, detail: null });
  }
  const lines = said
    .split("\n")
    .map((line) => line.replace(/^(?:fatal|error|remote): */i, "").trim())
    .filter((line) => line !== "" && !line.startsWith("warning:"));
  return new RepositoryFailed({ url, reason: "Unreadable", detail: lines.slice(0, 3).join(" ").slice(0, 500) });
};

export const failedFor = (url: string) => (reason: RepositoryFailed["reason"]) =>
  Effect.fail(new RepositoryFailed({ url, reason, detail: null }));

/** What a person can do something about, of all that may go wrong with `git`. */
export const translations = (url: string) => {
  const failed = failedFor(url);
  return {
    GitExited: (error: GitExited) => Effect.fail(failureOf(url, error)),
    OutputTooLong: () => failed("TooManyFiles"),
    TimeoutError: () => failed("TimedOut"),
    PlatformError: () => failed("NotRun"),
  };
};

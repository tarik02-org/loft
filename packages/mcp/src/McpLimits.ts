import * as Duration from "effect/Duration";

export interface McpLimits {
  /** The most bytes of one answer, or of one event of a stream. */
  readonly maxBytes: number;
  /** The most bytes of one page of a list. There are many pages, and all of them are kept. */
  readonly maxListBytes: number;
  /** How long connecting and lists may take. */
  readonly answerMs: number;
  /** How long a call may go without a word of progress. */
  readonly silenceMs: number;
  /** How long a call may take in all, not counting the time a person takes to answer. */
  readonly callMs: number;
}

export const defaultLimits: McpLimits = {
  maxBytes: 32 * 1024 * 1024,
  maxListBytes: 4 * 1024 * 1024,
  answerMs: 30_000,
  silenceMs: Duration.toMillis("5 minutes"),
  callMs: Duration.toMillis("1 hour"),
};

import type { HarnessSettings } from "@earendil-works/pi-durable";
import { roomOf } from "@loft/domain/Model";
import { readOptions } from "@loft/engine/Engine";
import type { SessionSettings } from "@loft/engine/Engine";
import * as Schema from "effect/Schema";

import type { Retention } from "./models/keptFor.ts";

const between = (minimum: number, maximum: number) => Schema.isBetween({ minimum, maximum });

/** What a person can set of Pi. What is left out is as Pi has it. The app builds its form from this. */
export const PiOptions = Schema.Struct({
  keepRecentTokens: Schema.optionalKey(
    Schema.Int.check(between(0, 1_000_000)).annotate({
      title: "Kept word for word",
      description: "How many of the latest tokens stay unchanged when the thread is compacted. Default: 20,000.",
    }),
  ),
  retries: Schema.optionalKey(
    Schema.Int.check(between(0, 20)).annotate({
      title: "Retries",
      description:
        "Retries for questions outside a turn. In a thread, Loft retries up to twice before an answer starts.",
    }),
  ),
  timeoutSeconds: Schema.optionalKey(
    Schema.Int.check(between(5, 3600)).annotate({
      title: "Timeout",
      description: "After how many seconds without an answer a request counts as failed. Usually 600.",
    }),
  ),
  temperature: Schema.optionalKey(
    Schema.Finite.check(between(0, 2)).annotate({
      title: "Temperature",
      description: "Lower is more even, higher more varied. Models that think do not take it.",
    }),
  ),
  topP: Schema.optionalKey(
    Schema.Finite.check(between(0, 1)).annotate({
      title: "Top P",
      description: "Of the likeliest words, how large a share to choose from. Models that think may not take it.",
    }),
  ),
});
export type PiOptions = typeof PiOptions.Type;

export const readPiOptions = readOptions(PiOptions);

/** What Pi asks of a request, for all that a session asks of a model. */
export const harnessSettings = (
  { retries, timeoutSeconds }: PiOptions,
  cacheRetention?: Retention,
): HarnessSettings => ({
  // One at a time, each would wait for an answer to the one before it.
  steeringMode: "all",
  // Loft marks a submitted message delivered, so leaving it queued in Pi after a failed turn would strand it.
  afterFailedRun: "continue",
  stream: {
    ...(timeoutSeconds === undefined ? {} : { timeoutMs: timeoutSeconds * 1000 }),
    ...(cacheRetention === undefined ? {} : { cacheRetention }),
    // The vendors' libraries would try again by themselves, beside what is asked for here.
    ...(retries === undefined ? {} : { maxRetries: 0 }),
  },
  ...(retries === undefined ? {} : { retry: { enabled: retries > 0, maxRetries: retries } }),
});

/** Room for the summary itself, and for the answer after it. */
const LEAST_RESERVE = 4096;
/** At most so many tokens from where the summary is made in the background up to where the agent has to wait for it. */
const BACKGROUND = 32_768;
const KEPT = 20_000;

/**
 * Pi begins to sum up in the background at `window - reserve - background`, and has the agent wait for it from
 * `window - reserve` on. So the first is put where Loft says. Pi needs a window for that: without one it is as large as
 * the threshold needs.
 */
export const compactionOf = (
  { compactAt, model }: Pick<SessionSettings, "compactAt" | "model">,
  { keepRecentTokens = KEPT }: PiOptions,
) => {
  const { window } = model;
  if (compactAt === null) {
    // Still once the model refuses to take more. Nothing of it starts by itself where Pi has no window.
    return { window: window ?? 0, compaction: { keepRecentTokens } };
  }
  const size = window ?? compactAt + BACKGROUND + LEAST_RESERVE;
  // An eighth more is at most nine tenths of what `compactAt` is four fifths of, where a token may cost more.
  const background = Math.min(BACKGROUND, Math.floor(compactAt / 8));
  const waits = Math.max(compactAt, Math.min(compactAt + background, (roomOf(model) ?? size) - LEAST_RESERVE));
  return {
    window: size,
    compaction: {
      reserveTokens: Math.max(0, size - waits),
      backgroundTokens: waits - compactAt,
      // More than half would leave little to sum up, and it would begin again at once.
      keepRecentTokens: Math.min(keepRecentTokens, Math.floor(compactAt / 2)),
    },
  };
};

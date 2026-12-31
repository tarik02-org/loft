import type { ThreadUsage } from "@loft/domain/Usage";
import { shortTokens } from "@loft/domain/usageWords";

import type { Kinship, Relative } from "#/thread/relatives.ts";
import { awaitedWords } from "#/timeline/awaited.ts";

/** All that there is to say of a context, in lines. */
export const contextInWords = ({ context, window, compactsAt, dearerAbove }: ThreadUsage): string =>
  [
    context !== null && window !== null && `${Math.round((context / window) * 100)}% full`,
    window === null && "The size of this model's context is unknown",
    compactsAt !== null && `Compacted at about ${shortTokens(compactsAt)}`,
    dearerAbove !== null && `Above ${shortTokens(dearerAbove)}, every token costs more`,
  ]
    .filter((line) => line !== false)
    .join("\n");

/** What another thread is to this one, where its place in the list does not say so. */
export const KINSHIPS: Readonly<Record<Exclude<Kinship, "subagent">, string>> = {
  parent: "Started this",
  origin: "Forked from",
  fork: "Fork",
};

export const relativeInWords = ({ mark, awaited, thread }: Relative): string | undefined =>
  mark === "needsYou"
    ? "Needs you"
    : mark === "running"
      ? "Working"
      : thread.state === "failed"
        ? "Failed"
        : awaited.length > 0
          ? `Waiting for ${awaitedWords(awaited)}`
          : mark === "asks"
            ? "Has a question"
            : undefined;

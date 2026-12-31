import * as Schema from "effect/Schema";

import { wholeIn } from "./limits.ts";

export const KEEP_DAYS = { min: 0, max: 3650 } as const;
export const COPY_MB = { min: 0, max: 2048 } as const;

/** After how many days old threads can be cleaned up. */
export const CLEAN_DAYS = [30, 90] as const;

/** What becomes of files in conversations, and of what old threads keep. */
export const FileSettings = Schema.Struct({
  /** After how many days Loft deletes its copy of one; never with zero, or if nothing is said. */
  keepDays: Schema.optionalKey(wholeIn(KEEP_DAYS)),
  /** Up to how many MB a file that an agent shows is copied. A larger one is a link to where it is. */
  copyUpToMb: Schema.optionalKey(wholeIn(COPY_MB)),
  /** After how many days without a word a settled thread loses its output and its session; never if nothing is said. */
  cleanThreadsAfterDays: Schema.optionalKey(Schema.Literals(CLEAN_DAYS)),
});
export type FileSettings = typeof FileSettings.Type;

/** `copyUpToMb` when no settings say. */
export const COPY_UP_TO_MB = 10;

/** Whether files that agents show from an environment are copied, or stay there and are linked to. */
export const CopyRule = Schema.Literals(["always", "bySize", "never"]);
export type CopyRule = typeof CopyRule.Type;

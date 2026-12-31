import { USUAL_LOOK } from "@loft/domain/ThreadView";
import type { ThreadLook, ThreadView } from "@loft/domain/ThreadView";

/** The usual look of threads, but for these, and with the line of a turn over its work: what is behind it is seen there. */
export const lookWith = (view: Partial<ThreadView>): ThreadLook => ({
  ...USUAL_LOOK,
  view: { ...USUAL_LOOK.view, line: "above", ...view },
});
/** With a line for each step, and nothing folded. */
export const EACH = { isTogether: false, folds: false } as const;

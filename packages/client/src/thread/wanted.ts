import type { ItemPlace } from "@loft/domain/Search";
import type { BranchId, ThreadId } from "@loft/domain/Thread";
import { makeWanted } from "@loft/plugin/client/wanted";

// Where in a thread the person is to be led.

/** Something in a thread that is to be shown and marked for a moment. */
export interface WantedInThread {
  readonly place: ItemPlace;
  /** Folded ones, to mark. */
  readonly words: ReadonlyArray<string>;
  /** One quote to mark instead, by which one it is of those that are the same there. */
  readonly quote?: { readonly words: string; readonly nth: number; readonly isAnswer: boolean };
  /** The branch that shows it, where the thread shows another version. */
  readonly branchId?: BranchId;
}
export const wantedInThread = makeWanted<ThreadId, WantedInThread>();

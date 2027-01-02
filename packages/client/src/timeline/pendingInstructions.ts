import type * as Thread from "@loft/domain/Thread";
import type { PendingInstructions } from "@loft/domain/ThreadContext";

import type { RowOf } from "#/timeline/row.ts";
import * as RowId from "#/timeline/rowId.ts";

/** What the row says, before the agent has them and after. */
export const instructionsLabel = (isCleared: boolean | undefined): string =>
  isCleared === true ? "Instructions cleared" : "Instructions updated";

/** What goes with the next message, and the last position that the thread had as that was read. */
export interface ReadInstructions {
  readonly pending: PendingInstructions;
  readonly upTo: number;
}

/** With what the server says now, which is nothing until it has answered. */
export function withSaid(
  before: ReadInstructions | undefined,
  said: PendingInstructions | null | undefined,
  upTo: number,
): ReadInstructions | undefined {
  if (said === undefined || said === before?.pending) {
    return before;
  }
  return said === null ? undefined : { pending: said, upTo };
}

/** Whether the agent has them by now. They are read again only a moment after that. */
export const isDelivered = ({ upTo }: ReadInstructions, turns: ReadonlyArray<Pick<Thread.Turn, "items">>): boolean =>
  turns.at(-1)?.items.some(({ position, content }) => position > upTo && content._tag === "Instructions") === true;

/** The row that the note of them takes the place of. */
export const pendingNote = (
  { text, cleared }: PendingInstructions,
  { expanded, isSent }: { readonly expanded: boolean; readonly isSent: boolean },
): RowOf<"note"> => ({
  kind: "note",
  id: RowId.PENDING_INSTRUCTIONS,
  at: 0,
  label: instructionsLabel(cleared),
  text,
  item: undefined,
  isPending: !isSent,
  expanded,
});

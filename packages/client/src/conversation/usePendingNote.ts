import type * as Thread from "@loft/domain/Thread";
import { useMemo, useState } from "react";

import { instructionsRevision, usePendingInstructions } from "#/queries/context.ts";
import { isDelivered, pendingNote, withSaid } from "#/timeline/pendingInstructions.ts";
import type { ReadInstructions } from "#/timeline/pendingInstructions.ts";
import type { RowOf } from "#/timeline/row.ts";
import * as RowId from "#/timeline/rowId.ts";

interface PendingNoteOptions {
  readonly threadId: Thread.ThreadId;
  readonly turns: ReadonlyArray<Thread.Turn>;
  readonly running: boolean;
  readonly expanded: ReadonlySet<string>;
  /** Whether a message goes to the agent with them by now. */
  readonly isSent: boolean;
}

/** Updated instructions that go with the next message, as the row that the note of them takes the place of. */
export function usePendingNote({
  threadId,
  turns,
  running,
  expanded,
  isSent,
}: PendingNoteOptions): RowOf<"note"> | undefined {
  const hasTurn = turns.some(({ ordinal }) => ordinal > 0);
  const said = usePendingInstructions(threadId, hasTurn ? [instructionsRevision(turns), String(running)] : undefined);
  const [read, setRead] = useState<ReadInstructions>();
  const now = withSaid(read, said, turns.at(-1)?.items.at(-1)?.position ?? 0);
  if (now !== read) {
    setRead(now);
  }
  const pending = now === undefined || isDelivered(now, turns) ? undefined : now.pending;
  const isOpen = expanded.has(RowId.PENDING_INSTRUCTIONS);
  // By hand: a row that is another one is measured again.
  return useMemo(() => pending && pendingNote(pending, { expanded: isOpen, isSent }), [pending, isOpen, isSent]);
}

import type * as Thread from "@loft/domain/Thread";
import type { PendingInstructions } from "@loft/domain/ThreadContext";

import type { RowOf } from "#/timeline/row.ts";
import * as RowId from "#/timeline/rowId.ts";

/** What the row says, before the agent has them and after. */
export const instructionsLabel = (isCleared: boolean | undefined): string =>
  isCleared === true ? "Instructions cleared" : "Instructions updated";

type Message = Pick<RowOf<"user">, "id" | "waits">;

/** What goes with the next message, as it was first read. */
interface Read {
  readonly pending: PendingInstructions;
  /** The last position that the thread had then. */
  readonly upTo: number;
}

interface Now {
  readonly turns: ReadonlyArray<Pick<Thread.Turn, "items">>;
  /** Messages that no agent has taken yet. */
  readonly sent: ReadonlyArray<Message>;
  readonly expanded: boolean;
}

/** The row that the note of them takes the place of, and the message that it is under once one goes with them. */
export interface PendingNote {
  readonly note: RowOf<"note">;
  readonly under: string | undefined;
}

/** The server says which one it is, a moment after this page has sent it. Until then it is the one that it was. */
const carrierIn = ({ pending }: Read, sent: ReadonlyArray<Message>, before: string | undefined): string | undefined =>
  (
    sent.find(({ waits }) => waits !== undefined && waits.id === pending.carrier) ??
    sent.find(({ id, waits }) => id === before && waits?.isHeld !== true) ??
    (pending.carrier === undefined ? sent.find(({ waits }) => waits === undefined) : undefined)
  )?.id;

/** They are read again only a moment after the agent has them. */
const isTaken = ({ upTo }: Read, turns: Now["turns"]): boolean =>
  turns.at(-1)?.items.some(({ position, content }) => position > upTo && content._tag === "Instructions") === true;

/** For one thread again and again, with what the server says of them, which is nothing until it has answered. */
export function makePendingNote() {
  let read: Read | undefined;
  let last: PendingNote | undefined;
  return (said: PendingInstructions | null | undefined, { turns, sent, expanded }: Now): PendingNote | undefined => {
    if (said === null) {
      // The agent may have taken them with their message a moment ago, which the thread tells by itself.
      read = last?.under !== undefined && sent.some(({ id }) => id === last?.under) ? read : undefined;
    } else if (said !== undefined && said !== read?.pending) {
      // The same once more after a note of them came is not what that note was of.
      const isSame = last !== undefined && said.text === last.note.text;
      read = { pending: said, upTo: isSame && read ? read.upTo : (turns.at(-1)?.items.at(-1)?.position ?? 0) };
      last = isSame ? last : undefined;
    }
    if (read === undefined || isTaken(read, turns)) {
      last = undefined;
      return last;
    }
    const { text, cleared } = read.pending;
    const under = carrierIn(read, sent, last?.under);
    // A row that is another one is measured again.
    if (last?.under !== under || last?.note.text !== text || last.note.expanded !== expanded) {
      last = {
        under,
        note: {
          kind: "note",
          id: RowId.PENDING_INSTRUCTIONS,
          at: 0,
          label: instructionsLabel(cleared),
          text,
          item: undefined,
          isPending: under === undefined,
          expanded,
        },
      };
    }
    return last;
  };
}

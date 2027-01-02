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
  /** The messages that were on their way then, which go without it. */
  readonly without: ReadonlySet<string>;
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

const carrierIn = ({ pending, without }: Read, sent: ReadonlyArray<Message>): string | undefined => {
  const going = sent.filter(({ waits }) => waits?.isHeld !== true);
  const told = going.find(({ waits }) => waits !== undefined && waits.id === pending.carrier);
  return (told ?? going.find(({ id }) => !without.has(id)))?.id;
};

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
      read = read !== undefined && !isTaken(read, turns) && carrierIn(read, sent) !== undefined ? read : undefined;
    } else if (said !== undefined && said !== read?.pending) {
      read =
        said.text === read?.pending.text
          ? { ...read, pending: said }
          : {
              pending: said,
              upTo: turns.at(-1)?.items.at(-1)?.position ?? 0,
              without: new Set(sent.map(({ id }) => id)),
            };
    }
    if (read === undefined || isTaken(read, turns)) {
      last = undefined;
      return last;
    }
    const { text, cleared } = read.pending;
    const under = carrierIn(read, sent);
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

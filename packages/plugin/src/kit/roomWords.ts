import type { ConnectionStatus } from "@loft/domain/ConnectionStatus";
import type { ShownRoom, Stuck } from "@loft/domain/Room";
import { roomText } from "@loft/domain/Vitals";
import * as Plural from "@loft/utils/Plural";

const DAY = 24 * 3_600_000;

const countOf = ({ archived }: ShownRoom): string => Plural.count(archived, "sandbox", "sandboxes");

/** For the row of a server, for as long as it is news. */
export const roomMade = (room: ShownRoom | undefined, now: number): string | undefined =>
  room !== undefined && room.archived > 0 && (room.until === null || now - room.until < DAY)
    ? `${countOf(room)} archived to make room`
    : undefined;

const asSentence = (text: string): string => (/[.!?]$/.test(text) ? text : `${text}.`);

function whyStuck(room: ShownRoom, { why, detail }: Stuck): string {
  const said = detail === null ? "" : ` ${asSentence(detail)}`;
  switch (why) {
    case "nothing":
      return `Its disk is almost full, and Loft can't archive anything else there.${said}`;
    case "vain":
      return `Its disk is almost full. Loft archived ${countOf(room)}, but that didn't help: something else on the server fills the disk, or keeps what was deleted, as snapshots do. Free up space there. Loft tries again after an hour.`;
    case "failed":
      return `Its disk is almost full, and Loft couldn't archive sandboxes to make room.${said} It tries again after an hour.`;
  }
}

/** How a server does, with what Loft does for the room on its disk. That it does not answer goes first. */
export function withRoom(status: ConnectionStatus, room: ShownRoom | undefined): ConnectionStatus {
  if (room === undefined) {
    return status;
  }
  const isWell = status.state._tag === "Well";
  return {
    state:
      isWell && room.stuck !== null
        ? { _tag: "Broken", says: "Disk almost full", why: whyStuck(room, room.stuck), needsPerson: true }
        : isWell && room.until === null
          ? { _tag: "Busy", says: "Making room" }
          : status.state,
    facts: [
      ...status.facts,
      ...(room.archived === 0
        ? []
        : [
            {
              name: "Archived for room",
              value: {
                _tag: "Time" as const,
                at: room.since,
                what: `${countOf(room)}, ${roomText(room.bytes)}`,
                until: null,
              },
            },
          ]),
    ],
  };
}

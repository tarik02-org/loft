import { unheard } from "@loft/utils/answering";
import { fileNow } from "@loft/client/queries/files";
import { useComputers } from "@loft/client/queries/lists";
import { isGiven, ticketOf } from "@loft/domain/Computer";
import type { Computer } from "@loft/domain/Computer";
import type { Attachment } from "@loft/domain/Attachment";
import type { EnvironmentId } from "@loft/domain/Environment";

import { useStart } from "@loft/plugin/client/start";
import * as Effect from "effect/Effect";

import { useThisComputer } from "#/components/environments/useThisComputer.ts";
import { host } from "#/host/here.ts";

interface Place {
  /** Nothing of an environment that is gone. */
  readonly environmentId: EnvironmentId | null;
  readonly path: string;
}
interface HeldTicket {
  readonly ticket: Computer["tickets"][number];
  /** Whether the person is at the computer that it is of, and can take it away. */
  readonly isHere: boolean;
}

/** What agents only read because somebody dropped it into a conversation. */
export function useTickets() {
  const key = useThisComputer()?.key ?? null;
  const computers = useComputers();
  const start = useStart();
  const of = ({ environmentId, path }: Place): HeldTicket | undefined => {
    const computer = computers.find((one) => one.environmentId === environmentId);
    const ticket =
      computer === undefined || isGiven(computer.rules ?? { folders: [] }, path)
        ? undefined
        : ticketOf(computer.tickets, path);
    return ticket === undefined
      ? undefined
      : { ticket, isHere: computer?.key === key && host.computer?.takeBack !== undefined };
  };
  /** Has nobody read what was taken away from a message before that was sent, unless another conversation has it. */
  const forget = (place: Place): boolean => {
    const held = of(place);
    const goes = held?.isHere === true && !held.ticket.isUsed && held.ticket.path === place.path;
    if (goes) {
      unheard(host.computer?.takeBack?.(place.path, false));
    }
    return goes;
  };
  return {
    of,
    forget,
    /** The same of a file that was with it. Calls back if agents cannot read it any more. */
    release: ({ id }: Pick<Attachment, "id">, onReleased: () => void) => {
      if (host.computer?.takeBack !== undefined) {
        start(
          fileNow(id).pipe(
            Effect.map((now) => {
              const link = now?.link ?? null;
              if (link !== null && forget(link)) {
                onReleased();
              }
            }),
            Effect.ignore,
          ),
        );
      }
    },
  };
}

export const saysOf = ({ isHere }: HeldTicket, environment: string): string =>
  isHere ? "Read only, from this computer" : `Read only · ${environment}`;

import { tagged } from "@loft/domain/messageTags";
import type { MessageTicket } from "@loft/domain/Thread";
import * as JsonText from "@loft/utils/JsonText";

import { escaped } from "./outside.ts";

/** What of a message's files and folders was dropped from a computer for this alone, as an agent reads of it. */
export const renderTickets = (tickets: ReadonlyArray<MessageTicket>): string =>
  tagged("tickets", [
    "The person has given you these to read. You cannot write them.",
    ...(tickets.some(({ waits }) => waits)
      ? ["What runs there began before those that say `waits`, so `bash` does not see them yet. `read` and `copy` do."]
      : []),
    ...tickets.map(({ path, environment, waits }) =>
      escaped(JsonText.of({ path, at: environment, ...(waits ? { waits } : {}) })),
    ),
  ]);

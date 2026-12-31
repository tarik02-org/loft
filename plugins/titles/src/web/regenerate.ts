import { makeCommand } from "@loft/plugin/client/Command";
import { clientOf } from "@loft/plugin/client/OtherHalf";
import { orTell, tell } from "@loft/plugin/client/tell";
import type { Entry } from "@loft/plugin/web/Entries";
import * as Effect from "effect/Effect";
import { SparklesIcon } from "lucide-react";

import { TitleRpcs } from "../TitleRpcs.ts";
import { ID } from "../Titles.ts";

const LABEL = "Regenerate title";
export const REGENERATE = makeCommand({
  plugin: ID,
  name: "regenerate",
  title: LABEL,
  group: "This thread",
  keys: [],
  words: "rename name thread",
});

/** In the menu of a thread, and among the commands for the one that is open. */
export const regenerate = Effect.map(clientOf(TitleRpcs, { regenerate: "once", retitle: "same" }), (client): Entry => ({
  at: "thread",
  label: LABEL,
  icon: SparklesIcon,
  command: REGENERATE,
  run: ({ id: threadId }) =>
    client.regenerate({ threadId }).pipe(
      tell(({ was, is }) =>
        was === is
          ? `The title is still “${is}”`
          : {
              says: `Renamed to “${is}”`,
              action: {
                name: "Undo",
                run: client.retitle({ threadId, was: is, is: was }).pipe(orTell("Couldn't restore the title")),
              },
            },
      ),
      orTell("Couldn't regenerate the title"),
    ),
}));

import { changeDraft, useDraft, usePlaceStore } from "@loft/plugin/client/view";
import * as Schema from "effect/Schema";

import { isSameText } from "../contract/sameText.ts";
import type { Comment, ItemRef } from "../contract/Forge.ts";

const Rewritten = Schema.Struct({ body: Schema.String, was: Schema.String });

/** What a person makes of a comment of theirs, which is kept until they save it or give it up. */
export function useRewriting(of: ItemRef, { id, body }: Pick<Comment, "id" | "body">) {
  const name = `rewrite ${JSON.stringify(of)} ${id}`;
  const store = usePlaceStore();
  const [kept, keep] = useDraft(name, Rewritten);
  return {
    name,
    text: kept?.body,
    was: kept?.was ?? body,
    /** It was changed elsewhere since, and so was this. */
    isContested: kept !== undefined && !isSameText(kept.was, body) && !isSameText(kept.body, body),
    begin: () => {
      keep(kept ?? { body, was: body });
    },
    write: (to: (text: string) => string) => {
      changeDraft(store, name, Rewritten, (latest) =>
        latest === undefined ? undefined : { ...latest, body: to(latest.body) },
      );
    },
    /** It is to take the place of what is there now. */
    keepMine: () => {
      changeDraft(store, name, Rewritten, (latest) => (latest === undefined ? undefined : { ...latest, was: body }));
    },
    /** Lets go of it, unless there is more of it since. */
    done: (saved?: string) => {
      changeDraft(store, name, Rewritten, (latest) =>
        saved === undefined || latest?.body === saved ? undefined : latest,
      );
    },
  };
}

import { mentionsIn } from "@loft/domain/Mention";
import type { ItemContent } from "@loft/domain/Thread";
import type { Known } from "@loft/domain/Who";
import type { Projection } from "@loft/plugin/server/Projection";

import { CONTACTS, isContactId, PERSON } from "../Contact.ts";
import type { ContactId, How } from "../Contact.ts";

/** Those that `appearancesIn` finds somebody in. */
export const KINDS = ["User", "ToolResult", "Outcome"] as const satisfies Projection["kinds"];

/** Who came up in an item: somebody in a service, or one of the contacts. */
export type Appearance =
  | { readonly how: Exclude<How, "named">; readonly who: Known }
  | { readonly how: "named"; readonly contactId: ContactId };

/** Whom a text speaks of, each once. */
const contactsIn = (text: string): ReadonlyArray<ContactId> => [
  ...new Set(
    mentionsIn(text).flatMap(({ plugin, kind, id }) =>
      plugin === CONTACTS && kind === PERSON && isContactId(id) ? [id] : [],
    ),
  ),
];

/**
 * Who wrote it, also if somebody else has only passed it on, whom the person named in it, and whom a call told of. Whom somebody else names is their word alone, and
 * an agent that repeats a name has not met anybody.
 */
export const appearancesIn = (content: ItemContent): ReadonlyArray<Appearance> => {
  if (content._tag === "User") {
    return [
      ...(content.writer === undefined ? [] : [{ how: "wrote" as const, who: content.writer }]),
      ...(content.forwarded?.writer === undefined ? [] : [{ how: "wrote" as const, who: content.forwarded.writer }]),
      ...(content.from === undefined
        ? contactsIn(content.forwarded === undefined ? content.text : (content.forwarded.note ?? "")).map(
            (contactId) => ({ how: "named" as const, contactId }),
          )
        : []),
    ];
  }
  return content._tag === "ToolResult" || content._tag === "Outcome"
    ? (content.people ?? []).map(({ how, ...who }) => ({ how, who }))
    : [];
};

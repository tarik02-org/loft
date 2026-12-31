import { tabOf } from "@loft/plugin/client/Tab";
import * as Schema from "effect/Schema";

import { CONTACTS, ContactId, PERSON } from "../Contact.ts";

export const PERSON_TAB = tabOf({
  plugin: CONTACTS,
  name: PERSON,
  params: Schema.Struct({ contactId: ContactId }),
  mention: ({ contactId }) => ({ kind: PERSON, id: contactId }),
  isLookedAt: true,
});

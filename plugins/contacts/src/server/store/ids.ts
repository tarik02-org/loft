import { rows } from "@loft/database/Store";
import * as Schema from "effect/Schema";

import { ContactId } from "../../Contact.ts";

export const asIds = rows(Schema.Struct({ id: ContactId }));

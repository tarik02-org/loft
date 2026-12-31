import { tabOf } from "@loft/plugin/client/Tab";
import * as Schema from "effect/Schema";

import { ENTER, PLUGIN } from "../topics.ts";

/** Leads into a portal of the person's own. The server's half sends browsers there. */
export const ENTER_TAB = tabOf({
  plugin: PLUGIN,
  name: ENTER,
  params: Schema.Struct({ label: Schema.String, path: Schema.String }),
});

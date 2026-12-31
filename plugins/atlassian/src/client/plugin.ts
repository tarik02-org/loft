import { Calls } from "@loft/plugin/client/Calls";
import * as ClientPlugin from "@loft/plugin/client/ClientPlugin";

import { DESCRIPTION, NAME, PLUGIN } from "../about.ts";
import { CALLS } from "./calls.ts";

export const atlassianClient = ClientPlugin.make({
  id: PLUGIN,
  name: NAME,
  description: DESCRIPTION,
  layer: Calls.add(CALLS),
});

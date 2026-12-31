import { Adapters } from "@loft/plugin-coding/contract/Adapters";
import { Accounts } from "@loft/plugin-coding/contract/Accounts";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { SignIns } from "@loft/plugin/server/SignIns";
import * as Layer from "effect/Layer";

import { DESCRIPTION, NAME, PLUGIN } from "../about.ts";
import { makeAdapter } from "./adapter.ts";
import { confluence } from "./confluenceTools.ts";
import { ATLASSIAN, atlassianServiceAt } from "./service.ts";
import type { Atlassian } from "./service.ts";

export const atlassianPluginAt = (atlassian: Atlassian) =>
  ServerPlugin.make({
    id: PLUGIN,
    name: NAME,
    description: DESCRIPTION,
    uses: [Adapters, Accounts],
    layer: Layer.mergeAll(
      SignIns.add(atlassianServiceAt(atlassian)),
      Adapters.addMade(makeAdapter(atlassian)),
      confluence(atlassian),
    ),
  });

export const atlassianPlugin = atlassianPluginAt(ATLASSIAN);

export default atlassianPlugin;

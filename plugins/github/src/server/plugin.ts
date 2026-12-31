import { Adapters } from "@loft/plugin-coding/contract/Adapters";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { SignIns } from "@loft/plugin/server/SignIns";
import * as Layer from "effect/Layer";

import { makeAdapter } from "./adapter.ts";
import { githubService } from "./service.ts";

export const githubPlugin = ServerPlugin.make({
  id: "github",
  name: "GitHub",
  description: "Pull requests, issues and checks on GitHub, including your own GitHub server.",
  uses: [Adapters],
  layer: Layer.merge(SignIns.add(githubService), Adapters.addMade(makeAdapter())),
});
export default githubPlugin;

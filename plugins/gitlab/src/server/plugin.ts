import { Adapters } from "@loft/plugin-coding/contract/Adapters";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { SignIns } from "@loft/plugin/server/SignIns";
import * as Layer from "effect/Layer";

import { makeAdapter } from "./adapter.ts";
import { gitlabService } from "./service.ts";

export const gitlabPlugin = ServerPlugin.make({
  id: "gitlab",
  name: "GitLab",
  description: "Merge requests, issues and pipelines on GitLab, including your own GitLab server.",
  uses: [Adapters],
  layer: Layer.merge(SignIns.add(gitlabService), Adapters.addMade(makeAdapter())),
});

export default gitlabPlugin;

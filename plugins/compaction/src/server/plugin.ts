import { Rests } from "@loft/plugin/server/Rests";
import { Returns } from "@loft/plugin/server/Returns";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Layer from "effect/Layer";

import { DESCRIPTION, ID, NAME } from "../Compaction.ts";
import { beforeCacheEnds } from "./beforeCacheEnds.ts";
import { onReturn } from "./onReturn.ts";

export const compactionPlugin = ServerPlugin.make({
  id: ID,
  name: NAME,
  description: DESCRIPTION,
  layer: Layer.mergeAll(Rests.add(beforeCacheEnds), Returns.add(onReturn)),
});

export default compactionPlugin;

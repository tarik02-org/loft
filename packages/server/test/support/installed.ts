import * as NodeServices from "@effect/platform-node/NodeServices";
import type { ServerPlugin } from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";

import { ownFiles } from "../../src/plugins/ownFiles.ts";

/** All that come with Loft, as a server has them that is started from the sources. */
export const installedPlugins: ReadonlyArray<ServerPlugin> = await ownFiles.pipe(
  Effect.scoped,
  Effect.provide(NodeServices.layer),
  Effect.runPromise,
);

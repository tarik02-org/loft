import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { StorageKinds } from "@loft/plugin/server/StorageKinds";
import * as Layer from "effect/Layer";

import { ABOUT } from "../Bucket.ts";
import { S3Rpcs } from "../S3Rpcs.ts";
import { makeBuckets } from "./bucketStore.ts";
import { ConnectionsLive } from "./ConnectionsLive.ts";
import { ConnectionStoreLive } from "./ConnectionStoreLive.ts";
import { equipment } from "./equipment.ts";
import { handlers } from "./handlers.ts";
import { migrations, topics } from "./migrations.ts";
import { tools } from "./tools.ts";

/** Buckets: as storages of Loft's own files, and apart from these for agents to work with. */
export const s3Plugin = ServerPlugin.make({
  ...ABOUT,
  tables: { migrations, topics },
  layer: Layer.mergeAll(
    StorageKinds.addMade(makeBuckets()),
    equipment,
    tools,
    Layer.provide(answers(S3Rpcs), handlers),
  ).pipe(Layer.provideMerge(ConnectionsLive), Layer.provideMerge(ConnectionStoreLive)),
});

export default s3Plugin;

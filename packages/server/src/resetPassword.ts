import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { DataDirectoryLive } from "./site/DataDirectoryLive.ts";
import { issueSetupLink } from "./auth/setupLink.ts";
import { SiteLive } from "./site/SiteLive.ts";

/** Prints a link that sets a new password: whoever may write in the data directory is the owner. */
Effect.gen(function* () {
  yield* Console.log(yield* issueSetupLink(Duration.hours(1)));
}).pipe(
  Effect.provide(
    Layer.mergeAll(SiteLive, DataDirectoryLive).pipe(
      Layer.provideMerge(Layer.merge(NodeCrypto.layer, NodeServices.layer)),
    ),
  ),
  NodeRuntime.runMain,
);

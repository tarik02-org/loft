import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { LinkStoreTest } from "../src/server/LinkStoreTest.ts";
import { makeCodingHost } from "./codingHost.ts";
import { LinkGround, linkStoreContract } from "./linkStoreContract.ts";

linkStoreContract(
  Layer.unwrap(
    Effect.map(makeCodingHost(), ({ layer, thread, account }) =>
      Layer.merge(
        LinkStoreTest,
        Layer.succeed(LinkGround, {
          account: (address) => Effect.map(account([], address), ({ id }) => id),
          thread: (projectId) => thread(projectId === undefined ? {} : { projectId }),
        }),
      ).pipe(Layer.provide(layer)),
    ),
  ),
);

import { credentialRefOf } from "@loft/domain/Credential";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { givenStoreTest } from "../src/credentials/GivenStoreTest.ts";
import { GivenGround, givenStoreContract } from "./support/contracts/givenStore.ts";

const threads = new Map<ThreadId, { readonly begunFrom?: ThreadId | undefined }>();

givenStoreContract(
  Layer.merge(
    givenStoreTest(threads),
    Layer.succeed(GivenGround, {
      thread: ({ parentId, startedBy }) =>
        Effect.sync(() => {
          const id = ThreadId.make(crypto.randomUUID());
          threads.set(id, { begunFrom: parentId ?? startedBy });
          return id;
        }),
      credential: Effect.sync(() => credentialRefOf(`c-${crypto.randomUUID()}`)),
    }),
  ),
);

import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { NO_ZONE } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { makeStoredRows, storageStoreTest } from "../src/blobs/StorageStoreTest.ts";
import { attachmentStoreTest } from "../src/files/AttachmentStoreTest.ts";
import { storedFileStoreTest } from "../src/files/StoredFileStoreTest.ts";
import { AttachmentGround, attachmentStoreContract } from "./support/contracts/attachmentStore.ts";

const rows = makeStoredRows();

attachmentStoreContract(
  Layer.mergeAll(
    storageStoreTest(rows),
    attachmentStoreTest(rows),
    Layer.succeed(AttachmentGround, {
      project: Effect.sync(() => ProjectId.make(crypto.randomUUID())),
      pin: (id) =>
        Effect.sync(() => {
          rows.pinned.add(id);
        }),
      thread: () => Effect.sync(() => ThreadId.make(crypto.randomUUID())),
      environment: (name) =>
        Effect.sync(() => {
          const id = EnvironmentId.make(crypto.randomUUID());
          rows.environments.set(id, { id, name, target: { _tag: "Local" }, zones: NO_ZONE });
          return id;
        }),
      removeEnvironment: (id) =>
        Effect.sync(() => {
          rows.environments.delete(id);
        }),
      writes: (text) =>
        Effect.sync(() => {
          rows.texts.push(text);
        }),
      passes: (time) => TestClock.adjust(time),
    }),
  ),
  Effect.succeed(storedFileStoreTest(rows)),
);

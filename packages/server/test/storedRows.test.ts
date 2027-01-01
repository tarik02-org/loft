import { AttachmentId } from "@loft/domain/Attachment";
import { EnvironmentId } from "@loft/domain/Environment";
import { ThreadId } from "@loft/domain/Thread";
import { NO_ZONE } from "@loft/domain/Zones";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { StorageStore } from "../src/blobs/StorageStore.ts";
import { changeIn, makeStoredRows, newAttachment, storageStoreTest } from "../src/blobs/StorageStoreTest.ts";
import { newMachine } from "../src/environments/MachineStoreTest.ts";
import { storedFileStoreTest } from "../src/files/StoredFileStoreTest.ts";
import { uploadStoreTest } from "../src/files/UploadStoreTest.ts";
import { SPEC } from "./support/contracts/machineStore.ts";
import { StoredGround, storedRowsContract } from "./support/contracts/storedRows.ts";

const rows = makeStoredRows();
const { attachments, environments, machines } = rows;

storedRowsContract(
  Layer.mergeAll(
    storageStoreTest(rows),
    uploadStoreTest(rows),
    Layer.succeed(StoredGround, {
      attachment: (name, fileId) =>
        Effect.sync(() => {
          const id = AttachmentId.make(crypto.randomUUID());
          attachments.set(id, newAttachment({ id, name, fileId }));
          return id;
        }),
      fileOf: (id) => Effect.sync(() => attachments.get(id)?.fileId),
      thread: (attachmentId, title) =>
        Effect.sync(() => {
          const id = ThreadId.make(crypto.randomUUID());
          changeIn(attachments, attachmentId, () => true, { thread: { id, title } });
          return id;
        }),
      machine: (name, archive) =>
        Effect.sync(() => {
          const id = EnvironmentId.make(crypto.randomUUID());
          environments.set(id, { id, name, target: { _tag: "Local" }, zones: NO_ZONE });
          machines.set(id, {
            ...newMachine({ id, spec: SPEC, projectId: null, kept: true, by: undefined }, 0),
            archive,
          });
          return id;
        }),
      another: Effect.map(Effect.scoped(Layer.build(storageStoreTest(rows))), Context.get(StorageStore)),
      passes: (time) => TestClock.adjust(time),
    }),
  ),
  Effect.succeed(storedFileStoreTest(rows)),
);

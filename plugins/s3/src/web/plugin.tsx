import { Connections } from "@loft/plugin/web/Connections";
import { StorageKinds } from "@loft/plugin/web/StorageKinds";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import { dialogLater } from "@loft/ui/dialogs";
import { later } from "@loft/ui/later";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { DatabaseIcon } from "lucide-react";

import { S3 } from "../Bucket.ts";
import { Client, within } from "../client/connections.ts";
import { s3Client } from "../client/plugin.ts";
import { BucketDialog } from "./BucketDialog.tsx";
import { bucketIn } from "./bucketIn.ts";
import { ConnectionsKnown } from "./ConnectionsKnown.tsx";

const ConnectionsPage = later(() => import("./Connections.tsx").then((file) => file.Connections));
const AddConnection = dialogLater(() => import("./Connections.tsx").then((file) => file.AddConnection));

const storages = StorageKinds.add({
  kind: S3,
  title: "S3 bucket",
  icon: DatabaseIcon,
  words: "aws amazon r2 cloudflare minio object store",
  detail: (settings) => {
    const bucket = bucketIn(settings);
    return bucket === undefined ? "" : new URL(bucket.endpoint).host;
  },
  Dialog: BucketDialog,
});

/** Buckets in the app: as storages of Loft's own files, and those that agents reach. */
export const s3WebPlugin = WebPlugin.drawn(s3Client, {
  layer: Layer.merge(
    storages,
    Layer.unwrap(
      Effect.map(Client, (client) => {
        const inS3 = within(client);
        return Connections.add({
          title: "S3",
          icon: DatabaseIcon,
          words: "buckets aws amazon r2 cloudflare minio garage object storage",
          for: "other",
          Known: (props) => inS3(<ConnectionsKnown {...props} />),
          Add: ({ onClose }) => inS3(<AddConnection onClose={onClose} />),
          body: () => inS3(<ConnectionsPage />),
        });
      }),
    ),
  ),
});

export default s3WebPlugin;

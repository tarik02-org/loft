import { FormDialog } from "@loft/ui/dialogs";
import { Field, Labeled, text } from "@loft/ui/fields";
import { Textarea } from "@loft/ui/textarea";
import { useState } from "react";

import { NAME } from "../Connection.ts";
import type { OpenBucket, S3Connection } from "../Connection.ts";
import { useSaveBucket } from "../client/connections.ts";
import { PrefixField, prefixIn } from "./ServiceFields.tsx";
import { useAccessKey } from "./useAccessKey.ts";

interface OpenBucketDialogProps {
  readonly bucket: OpenBucket;
  readonly connection: S3Connection;
  readonly onClose: () => void;
}

/** A bucket that agents reach: what they call it, how much of it, and with which key. */
export function OpenBucketDialog({ bucket, connection, onClose }: OpenBucketDialogProps) {
  const save = useSaveBucket();
  const [newId] = useState(() => crypto.randomUUID());
  const accessKey = useAccessKey({
    before: bucket.credential ?? undefined,
    name: bucket.name,
    purpose: `Signs in at the bucket ${bucket.name}`,
    none: `The one of ${connection.name}`,
    zones: connection.zones,
  });
  return (
    <FormDialog
      title={bucket.name}
      onClose={onClose}
      onSubmit={(form) => {
        const saveWith = (credential: OpenBucket["credential"]) =>
          save.run({
            newId,
            id: bucket.id,
            connectionId: connection.id,
            name: text(form, "name"),
            bucket: bucket.bucket,
            prefix: prefixIn(form),
            credential,
            about: text(form, "about"),
          });
        return accessKey.save(form, saveWith, () => saveWith(null));
      }}
    >
      <Field label="Name" name="name" required {...NAME} defaultValue={bucket.name} />
      <PrefixField before={bucket.prefix} hint="Agents only reach what is in it." />
      {accessKey.field}
      <Labeled label="What it is for" hint="Agents read this too.">
        <Textarea name="about" rows={2} defaultValue={bucket.about} />
      </Labeled>
    </FormDialog>
  );
}

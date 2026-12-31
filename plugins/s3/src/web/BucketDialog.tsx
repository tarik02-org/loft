import type { StorageDialogProps } from "@loft/plugin/web/StorageKinds";
import { FormDialog } from "@loft/ui/dialogs";
import { Field, text } from "@loft/ui/fields";
import { useState } from "react";

import { bucketIn } from "./bucketIn.ts";
import { EndpointField, PrefixField, prefixIn, RegionField, serviceIn } from "./ServiceFields.tsx";
import { useAccessKey } from "./useAccessKey.ts";

/** A bucket: which one, and how it is reached. The latter can be changed later. */
export function BucketDialog({ storage, onSave, onClose }: StorageDialogProps) {
  const place = storage?.place._tag === "Plugin" ? storage.place : undefined;
  const before = place && bucketIn(place.settings);
  const [called, setCalled] = useState(before?.bucket ?? "");
  const accessKey = useAccessKey({
    before: place?.credential ?? undefined,
    name: called || "bucket",
    purpose: `Stores files in the bucket ${called}`,
  });
  return (
    <FormDialog
      title={storage?.name ?? "Add an S3 bucket"}
      description="Loft tests it before saving."
      onClose={onClose}
      onSubmit={(form) => {
        const bucket = called.trim();
        return accessKey.save(form, (credential) =>
          onSave({
            name: storage === undefined ? bucket : text(form, "name"),
            settings: { ...(before ?? { bucket, prefix: prefixIn(form) }), ...serviceIn(form) },
            credential,
          }),
        );
      }}
    >
      {storage !== undefined && <Field label="Name" name="name" required defaultValue={storage.name} />}
      <EndpointField before={before} />
      {storage === undefined && (
        <Field
          label="Bucket"
          required
          value={called}
          onChange={({ target }) => {
            setCalled(target.value);
          }}
        />
      )}
      <RegionField before={before} />
      {storage === undefined && <PrefixField />}
      {accessKey.field}
    </FormDialog>
  );
}

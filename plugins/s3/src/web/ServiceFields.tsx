import { Field, text } from "@loft/ui/fields";

import type { Bucket } from "../Bucket.ts";

interface ServiceFieldProps {
  readonly before: Pick<Bucket, "endpoint" | "region"> | undefined;
}

/** Where a service with buckets is. */
export const EndpointField = ({ before }: ServiceFieldProps) => (
  <Field
    label="Service address"
    name="endpoint"
    required
    pattern="https?://[^\s\/]+\/?"
    title="Such as https://s3.eu-central-1.amazonaws.com, without the bucket"
    placeholder="https://<account>.r2.cloudflarestorage.com"
    defaultValue={before?.endpoint}
  />
);
export const RegionField = ({ before }: ServiceFieldProps) => (
  <Field label="Region" name="region" required defaultValue={before?.region ?? "auto"} />
);
export const serviceIn = (form: FormData): Pick<Bucket, "endpoint" | "region"> => ({
  endpoint: text(form, "endpoint").replace(/\/+$/, ""),
  region: text(form, "region"),
});

export const PrefixField = ({ before, hint }: { readonly before?: string; readonly hint?: string }) => (
  <Field
    label="Folder in the bucket"
    name="prefix"
    pattern="[\w.\-\/]*"
    placeholder="None"
    defaultValue={before}
    hint={hint}
  />
);
/** With the slash at its end that the names of objects have. */
export const prefixIn = (form: FormData): string => {
  const folder = text(form, "prefix").replace(/^\/+|\/+$/g, "");
  return folder === "" ? "" : `${folder}/`;
};

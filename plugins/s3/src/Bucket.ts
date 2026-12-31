import { PluginId } from "@loft/domain/Plugin";
import { StorageKindId } from "@loft/domain/Storage";
import * as Schema from "effect/Schema";

export const ABOUT = {
  id: PluginId.make("s3"),
  name: "S3",
  description: "Your S3 buckets, for your agents and for the files of Loft itself.",
};
export const S3 = StorageKindId.make("s3");

/** Which bucket, and where. Its credential is a login: the ID of an access key, and its secret as the password. */
export const Bucket = Schema.Struct({
  endpoint: Schema.String.check(Schema.isPattern(/^https?:\/\/[^\s/]+$/)),
  region: Schema.NonEmptyString,
  bucket: Schema.NonEmptyString,
  /** What the names of all objects begin with. */
  prefix: Schema.String.check(Schema.isPattern(/^(?:[\w.-]+\/)*$/)),
});
export type Bucket = typeof Bucket.Type;

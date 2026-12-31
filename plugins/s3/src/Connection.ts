import { CredentialRef } from "@loft/domain/Credential";
import { nameIn } from "@loft/domain/limits";
import type { NameShape } from "@loft/domain/limits";
import { Zones } from "@loft/domain/Zones";
import * as Schema from "effect/Schema";

import { Bucket } from "./Bucket.ts";

// What agents reach over S3. The buckets that Loft keeps its own files in are storages, and none of these.

export const ConnectionId = Schema.String.pipe(Schema.brand("S3ConnectionId"));
export type ConnectionId = typeof ConnectionId.Type;
export const BucketId = Schema.String.pipe(Schema.brand("S3BucketId"));
export type BucketId = typeof BucketId.Type;

/** Settings, policies and agents call connections and buckets by it, so no two have the same. */
export const NAME: NameShape = {
  pattern: "[A-Za-z0-9][A-Za-z0-9_.\\-]*",
  maxLength: 80,
  title: "Letters, digits, dots, dashes and underscores",
};

/** As a service calls it, which allows no other signs either. */
const bucketName = nameIn(NAME);

const ofBucket = {
  /** What people, agents and settings call it. */
  name: nameIn(NAME),
  bucket: bucketName,
  /** What the names of all objects begin with that agents reach there. */
  prefix: Bucket.fields.prefix,
  /** In place of that of the connection. */
  credential: Schema.NullOr(CredentialRef),
  /** What it is for: agents read it. */
  about: Schema.String,
};
/** A bucket that a person opened to agents by itself. */
export const OpenBucket = Schema.Struct({ id: BucketId, ...ofBucket });
export type OpenBucket = typeof OpenBucket.Type;
export const SaveBucket = Schema.Struct({
  id: Schema.NullOr(BucketId),
  connectionId: ConnectionId,
  ...ofBucket,
});
export type SaveBucket = typeof SaveBucket.Type;

const ofConnection = {
  /** For good: policies speak of all its buckets by it. */
  name: nameIn(NAME),
  endpoint: Bucket.fields.endpoint,
  region: Bucket.fields.region,
  /** A login: the ID of an access key, and its secret as the password. */
  credential: CredentialRef,
  /** Whether agents reach all buckets that the key lists, also those that are made later. */
  hasAll: Schema.Boolean,
  /** The buckets that they do not reach even so. */
  except: Schema.Array(bucketName),
  /** Whose threads may use its buckets. */
  zones: Zones,
};
export const SaveConnection = Schema.Struct({ id: Schema.NullOr(ConnectionId), ...ofConnection });
export type SaveConnection = typeof SaveConnection.Type;

/** A service with buckets, and how Loft signs in there. */
export const S3Connection = Schema.Struct({ id: ConnectionId, ...ofConnection, buckets: Schema.Array(OpenBucket) });
export type S3Connection = typeof S3Connection.Type;

/** What the key of a connection lists. */
export const FoundBuckets = Schema.Struct({
  /** Without those that Loft keeps its own files in. */
  names: Schema.Array(Schema.String),
  /** Those, which agents never reach. */
  own: Schema.Array(Schema.String),
  /** Why nothing is listed. */
  whyNot: Schema.NullOr(Schema.String),
});
export type FoundBuckets = typeof FoundBuckets.Type;

export class S3Problem extends Schema.TaggedError<S3Problem>()("S3Problem", { detail: Schema.String }) {
  override get message(): string {
    return this.detail;
  }
}

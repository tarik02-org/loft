import * as Listed from "@loft/utils/Listed";
import * as Plural from "@loft/utils/Plural";

import type { OpenBucket, S3Connection } from "../Connection.ts";

/** A row of the list: a connection, or a bucket below it. */
export type S3Row =
  | { readonly _tag: "Connection"; readonly connection: S3Connection }
  | { readonly _tag: "Bucket"; readonly bucket: OpenBucket; readonly connection: S3Connection };

export const s3Rows = (connections: ReadonlyArray<S3Connection>): ReadonlyArray<S3Row> =>
  connections.flatMap((connection) => [
    { _tag: "Connection", connection } as const,
    ...connection.buckets.map((bucket) => ({ _tag: "Bucket", bucket, connection }) as const),
  ]);

/** What agents reach there: `All buckets except ledger`, or `2 buckets`. */
const opened = ({ hasAll, except, buckets }: S3Connection): string =>
  hasAll
    ? `All buckets${except.length === 0 ? "" : ` except ${Listed.and(except)}`}`
    : Plural.count(buckets.length, "bucket");

/** `more` is what the page knows besides, such as zones. */
export const describeRow = (row: S3Row, more: ReadonlyArray<string | undefined> = []): string =>
  (row._tag === "Connection"
    ? [new URL(row.connection.endpoint).host, opened(row.connection), ...more]
    : [
        // The name says it mostly.
        row.bucket.name === row.bucket.bucket && row.bucket.prefix === ""
          ? undefined
          : `${row.bucket.bucket}/${row.bucket.prefix}`,
        ...more,
        row.bucket.about,
      ]
  )
    .filter((part) => part !== undefined && part !== "")
    .join(" · ");

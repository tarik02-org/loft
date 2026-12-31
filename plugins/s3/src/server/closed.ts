import type { PluginPlace } from "@loft/domain/Storage";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { S3 } from "../Bucket.ts";
import type { Bucket } from "../Bucket.ts";

/** Where Loft keeps its own files. They are encrypted, and each that is missing breaks something, so agents never get there. */
export type Closed = Pick<Bucket, "bucket" | "prefix">;

const decode = Schema.decodeUnknownEffect(Schema.Struct({ bucket: Schema.String, prefix: Schema.String }));

/** Fails for a storage that cannot be read: it could be anywhere. */
export const closedBy = (places: ReadonlyArray<PluginPlace>): Effect.Effect<ReadonlyArray<Closed>> =>
  Effect.forEach(
    places.filter(({ kind }) => kind === S3),
    ({ settings }) => Effect.orDie(decode(settings)),
  );

/** Some services take `/a//b` for `a/b`. */
const plain = (key: string): string => key.replace(/^\/+/, "").replaceAll(/\/{2,}/g, "/");

// By the name of the bucket alone: the same service may have several addresses, and nobody can tell from these whether they
// lead to the same. So a bucket of that name is closed at any other service too.

/** Whether a key is of Loft's own files, or a prefix has nothing else under it. */
export const isClosed = (closed: ReadonlyArray<Closed>, bucket: string, key: string): boolean =>
  closed.some((one) => one.bucket === bucket && (key.startsWith(one.prefix) || plain(key).startsWith(one.prefix)));

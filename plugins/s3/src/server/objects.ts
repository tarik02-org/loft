import * as Api from "@distilled.cloud/s3";
import type { ByteSource } from "@loft/utils/ByteSource";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import type { Reached } from "./Connections.ts";
import { S3Refusal } from "./refusal.ts";

// What is done with objects of a bucket that is reached. Whether a key is open there is asked before: `mustBeOpen`.

export interface ObjectFacts {
  readonly size: number;
  /** In milliseconds since the epoch. */
  readonly modifiedAt: number | null;
  readonly etag: string | null;
  readonly type: string | null;
  readonly storageClass: string | null;
  readonly metadata: Readonly<Record<string, string>>;
}

export const statOf = ({ bucket, ask }: Reached, key: string): Effect.Effect<ObjectFacts, S3Refusal> =>
  Effect.map(ask(Api.headObject({ Bucket: bucket, Key: key }), key), (head) => ({
    size: head.ContentLength ?? 0,
    modifiedAt: head.LastModified?.getTime() ?? null,
    etag: head.ETag ?? null,
    type: head.ContentType ?? null,
    storageClass: head.StorageClass ?? null,
    metadata: Object.fromEntries(
      Object.entries(head.Metadata ?? {}).flatMap(([name, value]) => (value === undefined ? [] : [[name, value]])),
    ),
  }));

/** An object as it was when it was looked at: one that is replaced meanwhile is not taken for its rest. */
export const sourceOf = (
  { bucket, name, ask }: Reached,
  key: string,
  { size, etag }: Pick<ObjectFacts, "size" | "etag">,
): ByteSource<S3Refusal> => ({
  size,
  read: (offset, length) =>
    length === 0
      ? Stream.empty
      : Stream.unwrap(
          Effect.map(
            ask(
              Api.getObject({
                Bucket: bucket,
                Key: key,
                Range: `bytes=${offset}-${offset + length - 1}`,
                ...(etag === null ? {} : { IfMatch: etag }),
              }),
              key,
            ),
            ({ Body = Stream.empty }) =>
              // BOUNDARY: The SDK body stream reports interrupted reads as untagged Error.
              Stream.mapError(
                Body,
                (cause) =>
                  new S3Refusal({
                    reason: { _tag: "Other" },
                    detail: `${name} stopped responding while ${key} was read`,
                    cause,
                  }),
              ),
          ),
        ),
});

/** Whether what is replaced or deleted can be had back; nothing where the service does not say. */
export const keepsVersions = ({ bucket, ask }: Reached): Effect.Effect<boolean | undefined> =>
  ask(Api.getBucketVersioning({ Bucket: bucket })).pipe(
    Effect.map(({ Status }) => Status === "Enabled"),
    Effect.option,
    Effect.map(Option.getOrUndefined),
  );

const isWithinCharacter = (byte: number | undefined): boolean => byte !== undefined && (byte & 0xc0) === 0x80;

export interface TextPart {
  readonly text: string;
  /** Where it begins among the bytes, without half of a character. */
  readonly skipped: number;
  readonly length: number;
}
/** The text of some bytes that may be cut anywhere; nothing if it is none. */
export const textIn = (bytes: Uint8Array, isEnd: boolean): TextPart | undefined => {
  const skipped = [0, 1, 2, 3].find((at) => !isWithinCharacter(bytes[at])) ?? 0;
  try {
    // With `stream`, it leaves out half of a character at the end.
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(skipped), {
      stream: !isEnd,
    });
    return text.includes("\0") ? undefined : { text, skipped, length: new TextEncoder().encode(text).length };
  } catch {
    return undefined;
  }
};

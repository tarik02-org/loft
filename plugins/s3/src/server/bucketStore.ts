import * as Api from "@distilled.cloud/s3";
import { BlobProblem, storageKind } from "@loft/plugin/server/StorageKinds";
import type { BlobStore, StorageSignIn } from "@loft/plugin/server/StorageKinds";
import * as ErrorText from "@loft/utils/ErrorText";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";

import { ABOUT, Bucket, S3 } from "../Bucket.ts";
import { withoutKey } from "./refusal.ts";
import { signedAs } from "./signedAs.ts";
import type { Operation } from "./signedAs.ts";

const unavailable = (detail: string, cause?: unknown) =>
  new BlobProblem({ reason: { _tag: "Unavailable" }, detail, ...(cause === undefined ? {} : { cause }) });

const isOfConnection = (error: unknown): boolean =>
  HttpClientError.isHttpClientError(error) && error.reason._tag === "TransportError";

/** An error with all that led to it, where the code of a broken connection is. */
const wholeOf = (error: unknown): string =>
  ErrorText.causesOf(error)
    .map((one) => ("code" in one ? `${String(one.code)}: ${one.message}` : one.message))
    .join(" <- ");

const bucketStore = (
  { endpoint, region, bucket, prefix }: Bucket,
  signIn: StorageSignIn,
  http: HttpClient.HttpClient,
): BlobStore => {
  const signedIn = Effect.fnUntraced(function* <A, E extends { readonly _tag: string; readonly message: string }>(
    operation: Operation<A, E>,
  ) {
    const { username, token } = yield* signIn;
    if (username === null) {
      return yield* unavailable("Its credential isn't a login with an access key ID and a secret access key");
    }
    const key = { username, token };
    return yield* operation.pipe(
      signedAs(http, { endpoint, region }, key),
      // BOUNDARY: Each S3 operation has a different SDK error union; storage distinguishes only missing keys from unavailability.
      Effect.mapError((error) => {
        if (error._tag === "NoSuchKey") {
          return new BlobProblem({ reason: { _tag: "Missing" }, detail: "The file isn't in the bucket" });
        }
        // The raw response may repeat the access key, even in the cause kept for the log.
        const cause = { name: withoutKey(error._tag, key), message: withoutKey(wholeOf(error), key) };
        if (isOfConnection(error)) {
          return unavailable(`The connection to the bucket ${bucket} failed`, cause);
        }
        const said = withoutKey(error.message, key) || cause.name;
        return unavailable(`The bucket ${bucket} can't be used: ${said}`, cause);
      }),
    );
  });
  const object = (name: string) => ({ Bucket: bucket, Key: `${prefix}${name}` });

  return {
    put: (name, bytes) => Effect.asVoid(signedIn(Api.putObject({ ...object(name), Body: bytes }))),
    get: Effect.fn("bucketStore.get")(function* (name) {
      const { Body } = yield* signedIn(Api.getObject(object(name)));
      if (Body === undefined) {
        return new Uint8Array();
      }
      // BOUNDARY: The SDK body stream fails with untagged Error after a successful GET.
      return yield* Effect.mapError(Stream.mkUint8Array(Body), (error) =>
        unavailable(`${bucket} stopped responding`, error),
      );
    }),
    list: Effect.fn("bucketStore.list")(function* (folder) {
      const pages = Api.listObjectsV2.pages({ Bucket: bucket, Prefix: `${prefix}${folder}` });
      const all = yield* signedIn(Stream.runCollect(pages));
      return all
        .flatMap(({ Contents = [] }) => Contents)
        .flatMap(({ Key }) => (Key === undefined ? [] : [Key.slice(prefix.length)]));
    }),
    remove: (name) =>
      signedIn(Api.deleteObject(object(name))).pipe(
        Effect.asVoid,
        Effect.catchReason("BlobProblem", "Missing", () => Effect.void),
      ),
  };
};

/** Buckets, as somewhere to keep files and archives. */
export const makeBuckets = Effect.fn("makeBuckets")(function* () {
  const http = yield* HttpClient.HttpClient;

  return storageKind({
    id: S3,
    name: ABOUT.name,
    settings: Bucket,
    open: (bucket, signIn) => bucketStore(bucket, signIn, http),
  });
});

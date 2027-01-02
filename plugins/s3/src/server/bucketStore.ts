import * as Api from "@distilled.cloud/s3";
import { presignOperation } from "@distilled.cloud/s3/Presign";
import type { PresignedRequest } from "@distilled.cloud/s3/Presign";
import { BlobProblem, storageKind } from "@loft/plugin/server/StorageKinds";
import type { BlobMeasure, BlobStore, SignedRequest, StorageSignIn } from "@loft/plugin/server/StorageKinds";
import * as ErrorText from "@loft/utils/ErrorText";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as Base64 from "effect/encoding/Base64";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import { ABOUT, Bucket, S3 } from "../Bucket.ts";
import { withoutKey } from "./refusal.ts";
import { signedAs } from "./signedAs.ts";
import type { Operation } from "./signedAs.ts";

const unavailable = (detail: string, cause?: unknown) =>
  new BlobProblem({ reason: { _tag: "Unavailable" }, detail, ...(cause === undefined ? {} : { cause }) });

/** In seconds: for a part to be written and read back, by one who tries for a minute each. */
const LASTS = 300;
/** What a store is tried with. */
const TRIED = {
  bytes: new Uint8Array(32),
  others: new Uint8Array(32).fill(1),
  measure: { size: 32, sha256: "66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925" },
};

const inBase64 = (sha256: string) => Base64.encode(Uint8Array.from(Buffer.from(sha256, "hex")));

const signedRequest = ({ url, headers }: PresignedRequest): SignedRequest => ({ url: Redacted.make(url), headers });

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

  const toPut = (name: string, { size, sha256 }: BlobMeasure) =>
    Effect.map(
      signedIn(
        presignOperation(Api.putObject)({
          ...object(name),
          ContentLength: size,
          ChecksumSHA256: inBase64(sha256),
          expiresIn: LASTS,
        }),
      ),
      signedRequest,
    );
  const measure = Effect.fn("bucketStore.measure")(function* (name: string) {
    const { ContentLength, ChecksumSHA256 } = yield* signedIn(
      Api.headObject({ ...object(name), ChecksumMode: "ENABLED" }),
    );
    const sha256 = Buffer.from(ChecksumSHA256 ?? "", "base64").toString("hex");
    return { size: ContentLength ?? 0, sha256 };
  });
  const remove = (name: string) =>
    signedIn(Api.deleteObject(object(name))).pipe(
      Effect.asVoid,
      Effect.catchReason("BlobProblem", "Missing", () => Effect.void),
    );

  /** Whether it is taken by such an address. Nothing is said of a failure, as that would say the address. */
  const isTaken = ({ url, headers }: SignedRequest, bytes: Uint8Array) =>
    http
      .execute(HttpClientRequest.put(Redacted.value(url), { headers }).pipe(HttpClientRequest.bodyUint8Array(bytes)))
      .pipe(
        Effect.map(({ status }) => status >= 200 && status < 300),
        Effect.orElseSucceed(() => undefined),
        Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
        Effect.scoped,
      );
  const holds = Effect.fn("bucketStore.holds")(function* (name: string) {
    const isStrict = (yield* isTaken(yield* toPut(name, TRIED.measure), TRIED.others)) === false;
    if (!isStrict || (yield* isTaken(yield* toPut(name, TRIED.measure), TRIED.bytes)) !== true) {
      return false;
    }
    const { size, sha256 } = yield* measure(name);
    return size === TRIED.measure.size && sha256 === TRIED.measure.sha256;
  });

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
    remove,
    direct: {
      holds: (name) => Effect.ensuring(holds(name), Effect.ignore(remove(name))),
      toPut,
      toGet: (name) =>
        Effect.map(signedIn(presignOperation(Api.getObject)({ ...object(name), expiresIn: LASTS })), signedRequest),
      measure,
    },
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

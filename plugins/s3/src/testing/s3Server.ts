import { createHash } from "node:crypto";

import type { CredentialRef } from "@loft/domain/Credential";
import type { PluginPlace } from "@loft/domain/Storage";
import * as PercentCode from "@loft/utils/PercentCode";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { S3 } from "../Bucket.ts";
import type { Bucket } from "../Bucket.ts";

/** Such a bucket as a storage. */
export const inBucket = (settings: Bucket, credential: CredentialRef): PluginPlace => ({
  _tag: "Plugin",
  kind: S3,
  settings,
  credential,
});

const xml = (body: string, status = 200) =>
  HttpServerResponse.text(`<?xml version="1.0"?>${body}`, { status, contentType: "application/xml" });
const refusal = (status: number, code: string, message: string) =>
  xml(`<Error><Code>${code}</Code><Message>${message}</Message></Error>`, status);
const together = (parts: Iterable<Uint8Array>) => Buffer.concat([...parts]);

const listing = (all: ReadonlyMap<string, Uint8Array>, query: URLSearchParams) => {
  const [prefix, delimiter] = [query.get("prefix") ?? "", query.get("delimiter") ?? ""];
  const entries = new Map<string, string>();
  for (const name of [...all.keys()].filter((one) => one.startsWith(prefix)).toSorted()) {
    const end = delimiter === "" ? -1 : name.indexOf(delimiter, prefix.length);
    const shown = end === -1 ? name : name.slice(0, end + delimiter.length);
    entries.set(
      shown,
      end === -1
        ? `<Contents><Key>${name}</Key><Size>${all.get(name)?.length}</Size><LastModified>2026-12-29T10:00:00.000Z</LastModified></Contents>`
        : `<CommonPrefixes><Prefix>${shown}</Prefix></CommonPrefixes>`,
    );
  }
  // Two at a time, so that whoever lists has to ask for more.
  const from = Number(query.get("continuation-token") ?? 0);
  const rest = entries.size > from + 2;
  return xml(
    `<ListBucketResult><IsTruncated>${rest}</IsTruncated>${
      rest ? `<NextContinuationToken>${from + 2}</NextContinuationToken>` : ""
    }${[...entries.values()].slice(from, from + 2).join("")}</ListBucketResult>`,
  );
};
const partly = (bytes: Uint8Array, range: string | undefined) => {
  const [, from, to] = /^bytes=(\d+)-(\d+)$/.exec(range ?? "") ?? [];
  const headers = { etag: `"${bytes.length}"`, "last-modified": "Tue, 29 Dec 2026 10:00:00 GMT" };
  if (from === undefined || to === undefined) {
    return HttpServerResponse.uint8Array(bytes, { headers });
  }
  return Number(from) >= bytes.length
    ? refusal(416, "InvalidRange", "Not there")
    : HttpServerResponse.uint8Array(bytes.subarray(Number(from), Number(to) + 1), {
        status: 206,
        headers: { ...headers, "content-range": `bytes ${from}-${to}/${bytes.length}` },
      });
};

/** Whether these are the bytes that a request says it has. */
const areAsSaid = (bytes: Uint8Array, headers: Readonly<Record<string, string | undefined>>) => {
  const said = headers["x-amz-checksum-sha256"];
  return said === undefined || said === createHash("sha256").update(bytes).digest("base64");
};

/** What an access key may do here, by its ID. */
export interface Rights {
  /** Without it, it may not ask which buckets there are. */
  readonly lists?: boolean;
  /** Those that it may use, without which that is all. */
  readonly buckets?: ReadonlyArray<string>;
}

/** As much of S3 as Loft uses. It believes every signature, and has the bucket `box` from the start. */
export const makeS3 = (
  /** What it keeps of what it is given. */
  keeps: (bytes: Uint8Array, key: string) => Uint8Array = (bytes) => bytes,
  /** Whether it refuses a request, by its method. */
  refuses: (method: string) => boolean = () => false,
  /** What a request waits for before anything is done. */
  waits: (method: string, key: string) => Effect.Effect<unknown> = () => Effect.void,
  /** Whether it looks at the checksums that requests have. */
  isStrict = true,
) => {
  const objects = new Map<string, Uint8Array>();
  const buckets = new Map([["box", objects]]);
  const keys = new Map<string, Rights>([["AKID", { lists: true }]]);
  const versioned = new Set<string>();
  /** Those that answer with what they were sent, as some services do where a signature is wrong. */
  const echoing = new Set<string>();
  /** The parts of uploads that are not whole, by the IDs of these. */
  const uploads = new Map<string, Map<number, Uint8Array>>();
  const seen = { largest: 0, requests: Array<string>(), uploads: 0 };

  return {
    objects,
    buckets,
    keys,
    versioned,
    echoing,
    uploads,
    /** The most bytes that came at once, all requests, and how many uploads came in parts. */
    seen,
    answer: Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const { method, headers } = request;
      const url = new URL(request.url, "http://s3");
      const query = url.searchParams;
      const [, bucket = "", key = ""] = /^\/([^/]*)\/?(.*)$/s.exec(url.pathname) ?? [];
      const name = Option.getOrThrow(PercentCode.decode(key));
      seen.requests.push(`${method} ${bucket}/${name}`);
      const signed = headers["authorization"] ?? `Credential=${query.get("X-Amz-Credential") ?? ""}`;
      const rights = keys.get(/Credential=([^/]+)\//.exec(signed)?.[1] ?? "");
      if (rights === undefined) {
        return refusal(403, "InvalidAccessKeyId", "Who are you?");
      }
      if (refuses(method) || rights.buckets?.includes(bucket) === false) {
        return refusal(403, "AccessDenied", "Not now");
      }
      if (echoing.has(bucket)) {
        return refusal(400, "StrangeSignature", `You sent ${signed}`);
      }
      if (bucket === "") {
        return rights.lists === true
          ? xml(
              `<ListAllMyBucketsResult><Buckets>${[...buckets.keys()]
                .map((one) => `<Bucket><Name>${one}</Name></Bucket>`)
                .join("")}</Buckets></ListAllMyBucketsResult>`,
            )
          : refusal(403, "AccessDenied", "Not now");
      }
      const all = buckets.get(bucket);
      if (all === undefined) {
        return refusal(404, "NoSuchBucket", "None");
      }
      const bytes = method === "PUT" ? new Uint8Array(yield* request.arrayBuffer) : undefined;
      yield* waits(method, name);
      const upload = query.get("uploadId");
      if (bytes !== undefined) {
        if (isStrict && !areAsSaid(bytes, headers)) {
          return refusal(400, "BadDigest", "Other bytes");
        }
        seen.largest = Math.max(seen.largest, bytes.length);
        if (upload !== null) {
          uploads.get(upload)?.set(Number(query.get("partNumber")), bytes);
        } else {
          all.set(name, keeps(bytes, name));
        }
        return HttpServerResponse.empty({ status: 200, headers: { etag: `"${bytes.length}"` } });
      }
      if (method === "POST") {
        if (upload === null) {
          seen.uploads += 1;
          uploads.set(String(seen.uploads), new Map());
          return xml(
            `<InitiateMultipartUploadResult><UploadId>${seen.uploads}</UploadId></InitiateMultipartUploadResult>`,
          );
        }
        const parts = [...(uploads.get(upload) ?? [])].toSorted(([one], [other]) => one - other);
        uploads.delete(upload);
        all.set(name, together(parts.map(([, part]) => part)));
        return xml("<CompleteMultipartUploadResult><ETag>whole</ETag></CompleteMultipartUploadResult>");
      }
      if (method === "DELETE") {
        if (upload === null) {
          all.delete(name);
        } else {
          uploads.delete(upload);
        }
        return HttpServerResponse.empty({ status: 204 });
      }
      if (name === "") {
        return query.has("versioning")
          ? xml(
              `<VersioningConfiguration>${versioned.has(bucket) ? "<Status>Enabled</Status>" : ""}</VersioningConfiguration>`,
            )
          : listing(all, query);
      }
      const found = all.get(name);
      return found === undefined
        ? method === "HEAD"
          ? HttpServerResponse.empty({ status: 404 })
          : refusal(404, "NoSuchKey", "None")
        : HttpServerResponse.setHeaders(
            partly(found, headers["range"]),
            headers["x-amz-checksum-mode"] === "ENABLED"
              ? { "x-amz-checksum-sha256": createHash("sha256").update(found).digest("base64") }
              : {},
          );
    }),
  };
};

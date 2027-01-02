import * as API from "@distilled.cloud/core/api";
import { ndjson } from "@distilled.cloud/core/ndjson";
import { BinaryResponse, BinaryStream } from "@distilled.cloud/core/protocol-rest";
import type { StreamFraming } from "@distilled.cloud/core/protocol-rest";
import * as Schema from "@distilled.cloud/core/schema-lite-typed";
import * as T from "@distilled.cloud/core/trait";
import { KubernetesServiceErrors } from "@distilled.cloud/kubernetes/Errors";
import { KubernetesProtocol } from "@distilled.cloud/kubernetes/Protocol";
import { Retry } from "@distilled.cloud/kubernetes/Retry";

// The package has an operation for each built-in kind and none for others. These take any kind, by its path, with the
// same sign-in, errors and retries.

const GREEDY = "/{path+}";
const Path = { path: Schema.String.pipe(T.Label("path")) };
const shared = { serviceErrors: KubernetesServiceErrors, protocol: KubernetesProtocol, retry: Retry };
const text = (name: string) => Schema.optional(Schema.String).pipe(T.Query(name));
const flag = (name: string) => Schema.optional(Schema.Boolean).pipe(T.Query(name));
const count = (name: string) => Schema.optional(Schema.Int).pipe(T.Query(name));

/** One, or some of a kind: as JSON, in the form that `accept` asks for. */
export const read = /*@__PURE__*/ API.make(() => ({
  ...shared,
  input: Schema.Struct({
    ...Path,
    accept: Schema.optional(Schema.String).pipe(T.Header("Accept")),
    labelSelector: text("labelSelector"),
    fieldSelector: text("fieldSelector"),
    limit: count("limit"),
    continue: text("continue"),
  }).pipe(T.Http({ method: "GET", uri: GREEDY })),
  output: Schema.Unknown,
}));

const Changing = {
  ...Path,
  fieldManager: text("fieldManager"),
  dryRun: text("dryRun"),
  force: flag("force"),
  body: Schema.Unknown.pipe(T.HttpBody()),
};

/** The type says YAML, which JSON is too. */
export const apply = /*@__PURE__*/ API.make(() => ({
  ...shared,
  input: Schema.Struct({
    ...Changing,
    contentType: Schema.Literal("application/apply-patch+yaml").pipe(T.Header("content-type")),
  }).pipe(T.Http({ method: "PATCH", uri: GREEDY })),
  output: Schema.Unknown,
}));

export const patch = /*@__PURE__*/ API.make(() => ({
  ...shared,
  input: Schema.Struct({
    ...Changing,
    contentType: Schema.Literal("application/merge-patch+json").pipe(T.Header("content-type")),
  }).pipe(T.Http({ method: "PATCH", uri: GREEDY })),
  output: Schema.Unknown,
}));

export const remove = /*@__PURE__*/ API.make(() => ({
  ...shared,
  input: Schema.Struct({ ...Path, body: Schema.Unknown.pipe(T.HttpBody()) }).pipe(
    T.Http({ method: "DELETE", uri: GREEDY }),
  ),
  output: Schema.Unknown,
}));

/** As bytes: that of the package reads a log as JSON, and one with a single line of JSON comes as an object. */
export const log = /*@__PURE__*/ API.make(() => ({
  ...shared,
  input: Schema.Struct({
    ...Path,
    container: text("container"),
    follow: flag("follow"),
    limitBytes: count("limitBytes"),
    previous: flag("previous"),
    sinceSeconds: count("sinceSeconds"),
    tailLines: count("tailLines"),
  }).pipe(T.Http({ method: "GET", uri: GREEDY })),
  output: BinaryStream.pipe(BinaryResponse()),
}));

/** A cluster does not know the type of `ndjson`, and answers so to one that asks for JSON. */
const LINES: StreamFraming = { ...ndjson, mediaType: "application/json" };

/** What changes, as it does, until the cluster ends it. */
export const watch = /*@__PURE__*/ API.makeStreaming(() => ({
  ...shared,
  input: Schema.Struct({
    ...Path,
    allowWatchBookmarks: flag("allowWatchBookmarks"),
    fieldSelector: text("fieldSelector"),
    resourceVersion: text("resourceVersion"),
    timeoutSeconds: count("timeoutSeconds"),
    watch: flag("watch"),
  }).pipe(T.Http({ method: "GET", uri: GREEDY })),
  output: Schema.Struct({ items: Schema.Array(Schema.Unknown) }),
  framing: LINES,
}));

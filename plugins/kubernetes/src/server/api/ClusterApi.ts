import type { KubernetesOpContext } from "@distilled.cloud/kubernetes/Protocol";
import { Credentials } from "@distilled.cloud/kubernetes/Credentials";
import * as Retry from "@distilled.cloud/kubernetes/Retry";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";

import { isSecret, JsonObject, nameOf, takeObject } from "../object.ts";
import type { KubeObject, Ref } from "../object.ts";
import type { Connecting } from "./connecting.ts";
import { Discovered, DISCOVERY, kindsIn } from "./discovery.ts";
import type { KindOf } from "./discovery.ts";
import * as Operations from "./operations.ts";
import { refusal, refusalOf, withoutToken } from "./refusal.ts";
import type { ApiError, ClusterRefusal } from "./refusal.ts";

const READS = Duration.seconds(30);
const CHANGES = Duration.seconds(60);
/** A cluster ends a watch by itself then. It says something at least once a minute, also where nothing changes. */
const WATCH_SECONDS = 290;
const SILENT = Duration.minutes(3);

/** By which a cluster knows what Loft has set. */
export const MANAGER = "loft";

const Listed = Schema.Struct({
  metadata: Schema.Struct({
    resourceVersion: Schema.optionalKey(Schema.String),
    continue: Schema.optionalKey(Schema.String),
    remainingItemCount: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  }),
  items: Schema.optionalKey(Schema.NullOr(Schema.Array(JsonObject))),
});
/** As `kubectl get` has it, for any kind: custom ones say themselves which columns they have. */
const TABLE = "application/json;as=Table;v=v1;g=meta.k8s.io";
const Table = Schema.Struct({
  kind: Schema.Literal("Table"),
  metadata: Listed.fields.metadata,
  columnDefinitions: Schema.Array(Schema.Struct({ name: Schema.String, priority: Schema.optionalKey(Schema.Finite) })),
  rows: Schema.optionalKey(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          cells: Schema.Array(Schema.Json),
          object: Schema.Struct({
            metadata: Schema.Struct({ name: Schema.String, namespace: Schema.optionalKey(Schema.String) }),
          }),
        }),
      ),
    ),
  ),
});
/** Reads what a cluster answers. */
type Read<A> = (answer: unknown) => Effect.Effect<A, Schema.SchemaError>;

const readListed = Schema.decodeUnknownEffect(Listed);
const readTable = Schema.decodeUnknownEffect(Table);
const readDiscovered = Schema.decodeUnknownOption(Discovered);
const isJsonObject = Schema.is(JsonObject);

const WatchEvent = Schema.Struct({
  type: Schema.Literals(["ADDED", "MODIFIED", "DELETED", "BOOKMARK", "ERROR"]),
  object: JsonObject,
});
/** It has a version, and no name. */
const Bookmark = Schema.Struct({ metadata: Schema.Struct({ resourceVersion: Schema.String }) });
const Status = Schema.Struct({
  code: Schema.optionalKey(Schema.Finite),
  message: Schema.optionalKey(Schema.String),
});

const readEvent = Schema.decodeUnknownEffect(WatchEvent);
const readBookmark = Schema.decodeUnknownEffect(Bookmark);
const readStatus = Schema.decodeUnknownEffect(Status);

export interface Some {
  readonly kind: KindOf;
  /** Without one, in all of them. */
  readonly namespace: string | undefined;
  readonly labels?: string | undefined;
  readonly fields?: string | undefined;
}
export interface Page extends Some {
  readonly limit: number;
  readonly page?: string | undefined;
}
export interface Further {
  /** To go on with. */
  readonly page: string | undefined;
  /** How many come after these, where the cluster says it. */
  readonly remaining: number | undefined;
}

export type Happened =
  | { readonly _tag: "There"; readonly object: KubeObject }
  | { readonly _tag: "Gone" }
  /** Nothing has changed until this version. */
  | { readonly _tag: "Still"; readonly resourceVersion: string };

/** What is asked of a log. */
export interface LogWanted {
  readonly container: string;
  readonly follow?: boolean;
  readonly limitBytes?: number;
  readonly previous?: boolean;
  readonly sinceSeconds?: number;
  readonly tailLines?: number;
}

export interface Patch {
  readonly body: Schema.Json;
  /** Of it, such as `scale`. */
  readonly subresource?: string;
}
export interface Apply {
  /** All that Loft wants to set there. */
  readonly body: Schema.Json;
  /** Takes over what others have set. */
  readonly force: boolean;
  /** Only answers what would come of it. */
  readonly isDryRun: boolean;
}

/** Where one is, or all of a kind. */
export const pathOf = (
  { group, version, plural }: KindOf,
  namespace: string | undefined,
  ...rest: ReadonlyArray<string>
): string =>
  [
    ...(group === "" ? ["api"] : ["apis", group]),
    version,
    ...(namespace === undefined ? [] : ["namespaces", namespace]),
    plural,
    ...rest,
  ].join("/");

export interface How {
  readonly what: string;
  readonly isChange?: boolean;
  readonly isSecret?: boolean;
}

const taken = (kind: KindOf, answer: unknown, what: string) => {
  const object = isJsonObject(answer) ? takeObject(kind, answer) : undefined;
  return object === undefined
    ? Effect.fail(refusal("Other", `${what}: Loft doesn't understand the answer`))
    : Effect.succeed(object);
};

const wanted = ({ kind, namespace, labels, fields, limit, page }: Page) => ({
  path: pathOf(kind, namespace),
  labelSelector: labels,
  fieldSelector: fields,
  limit,
  continue: page,
});
const further = ({ continue: page, remainingItemCount }: (typeof Listed.Type)["metadata"]): Further => ({
  page: page === "" ? undefined : page,
  remaining: remainingItemCount ?? undefined,
});

const changeOf = (ref: Ref) => ({ what: nameOf(ref), isChange: true, isSecret: isSecret(ref.kind) });

/** The API of one cluster, with the token of whoever asks. */
export const makeClusterApi = ({
  address,
  token,
  connecting,
  heard,
}: {
  readonly address: string;
  /** Read for each request: it may have been replaced. */
  readonly token: Effect.Effect<Redacted.Redacted, ClusterRefusal>;
  /** The connections to it, which others use too. */
  readonly connecting: Effect.Effect<Connecting, never, Scope.Scope>;
  /** What came of each request: nothing where it was answered well. */
  readonly heard: (error: ClusterRefusal | undefined) => Effect.Effect<void>;
}) => {
  const signedIn = Effect.gen(function* () {
    const { http } = yield* connecting;
    const secret = yield* token;
    return { http, secret, credentials: Effect.succeed({ token: secret, apiBaseUrl: address }) };
  });

  const ask = <A, E extends ApiError>(
    operation: Effect.Effect<A, E, KubernetesOpContext>,
    { what, isChange = false, isSecret: hasValues = false }: How,
  ): Effect.Effect<A, ClusterRefusal> =>
    Effect.gen(function* () {
      const { http, secret, credentials } = yield* signedIn;
      return yield* operation.pipe(
        // One that changed something and did not answer is not sent again: nobody knows whether it was done.
        isChange ? Retry.none : (same) => same,
        Effect.provideService(HttpClient.HttpClient, http),
        Effect.provideService(Credentials, credentials),
        // BOUNDARY: Every error of the client becomes one refusal, which has nothing of the token and of Secrets.
        Effect.mapError((error) => refusalOf(error, { token: secret, what, isChange, isSecret: hasValues })),
        Effect.timeoutOrElse({
          duration: isChange ? CHANGES : READS,
          orElse: () =>
            Effect.fail(
              isChange
                ? refusal("Unclear", `${what}: the cluster didn't answer in time. Look whether it was done.`)
                : refusal("Unreachable", "it doesn't answer in time"),
            ),
        }),
      );
    }).pipe(
      Effect.scoped,
      Effect.tap(() => heard(undefined)),
      Effect.tapError(heard),
    );

  const read = <A>(reading: Read<A>, input: Parameters<typeof Operations.read>[0], what: string) =>
    Effect.flatMap(ask(Operations.read(input), { what }), (answer) =>
      Effect.catchTag(reading(answer), "SchemaError", () =>
        Effect.fail(refusal("Other", `${what}: Loft doesn't understand the answer`)),
      ),
    );

  return {
    /** What kinds it has. */
    kinds: Effect.gen(function* () {
      const answers = yield* Effect.forEach(
        ["api", "apis"],
        (path) => ask(Operations.read({ path, accept: DISCOVERY }), { what: "The kinds of the cluster" }),
        { concurrency: 2 },
      );
      const all = answers.map((one) => readDiscovered(one));
      return all.every((one) => one._tag === "Some")
        ? all.flatMap(({ value }) => kindsIn(value))
        : yield* refusal("Other", "it's older than Kubernetes 1.27, which Loft needs");
    }),
    get: Effect.fn("ClusterApi.get")(function* (ref: Ref) {
      const path = pathOf(ref.kind, ref.namespace, ref.name);
      return yield* taken(ref.kind, yield* ask(Operations.read({ path }), { what: nameOf(ref) }), nameOf(ref));
    }),
    list: Effect.fn("ClusterApi.list")(function* (some: Page) {
      const { metadata, items } = yield* read(readListed, wanted(some), some.kind.plural);
      return {
        objects: (items ?? []).flatMap((item) => takeObject(some.kind, item) ?? []),
        resourceVersion: metadata.resourceVersion,
        ...further(metadata),
      };
    }),
    table: Effect.fn("ClusterApi.table")(function* (some: Page) {
      const { metadata, columnDefinitions, rows } = yield* read(
        readTable,
        { ...wanted(some), accept: TABLE },
        some.kind.plural,
      );
      return { columns: columnDefinitions, rows: rows ?? [], ...further(metadata) };
    }),

    /** What comes of it: how it is then. */
    apply: Effect.fn("ClusterApi.apply")(function* (ref: Ref, { body, force, isDryRun }: Apply) {
      const answer = yield* ask(
        Operations.apply({
          path: pathOf(ref.kind, ref.namespace, ref.name),
          contentType: "application/apply-patch+yaml",
          fieldManager: MANAGER,
          force,
          ...(isDryRun ? { dryRun: "All" } : {}),
          body,
        }),
        { ...changeOf(ref), isChange: !isDryRun },
      );
      return yield* taken(ref.kind, answer, nameOf(ref));
    }),
    patch: Effect.fn("ClusterApi.patch")(function* (ref: Ref, { body, subresource }: Patch) {
      const path = pathOf(ref.kind, ref.namespace, ref.name, ...(subresource === undefined ? [] : [subresource]));
      const contentType = "application/merge-patch+json";
      const sent = { path, contentType, fieldManager: MANAGER, body } as const;
      yield* ask(Operations.patch(sent), changeOf(ref));
    }),
    /** Deletes the very one with this ID, and no other one that has its name by now. */
    remove: Effect.fn("ClusterApi.remove")(function* (ref: Ref, uid: string) {
      const path = pathOf(ref.kind, ref.namespace, ref.name);
      yield* ask(
        Operations.remove({ path, body: { preconditions: { uid }, propagationPolicy: "Background" } }),
        changeOf(ref),
      );
    }),
    /** A part of one that is no object of its own, such as `scale`. */
    part: Effect.fn("ClusterApi.part")(function* <A>(ref: Ref, name: string, reading: Read<A>) {
      return yield* read(
        reading,
        { path: pathOf(ref.kind, ref.namespace, ref.name, name) },
        `${name} of ${nameOf(ref)}`,
      );
    }),

    log: (pod: Ref, options: LogWanted): Stream.Stream<Uint8Array, ClusterRefusal> =>
      Stream.unwrap(
        Effect.gen(function* () {
          const { http, secret, credentials } = yield* signedIn;
          const failed = (error: ApiError) =>
            refusalOf(error, { token: secret, what: `The log of ${nameOf(pod)}`, isChange: false, isSecret: false });
          const path = pathOf(pod.kind, pod.namespace, pod.name, "log");
          const bytes = yield* Operations.log({ path, ...options }).pipe(
            Effect.provideService(HttpClient.HttpClient, http),
            Effect.provideService(Credentials, credentials),
            // BOUNDARY: As in `ask`.
            Effect.mapError(failed),
          );
          // BOUNDARY: As in `ask`.
          return Stream.mapError(bytes, failed);
        }),
      ),

    /** What becomes of one, from a version of it on. It ends after some minutes, also if nothing happened. */
    watch: (ref: Ref, resourceVersion: string | undefined): Stream.Stream<Happened, ClusterRefusal> =>
      Stream.unwrap(
        Effect.gen(function* () {
          const { http, secret, credentials } = yield* signedIn;
          const asked = { token: secret, what: nameOf(ref), isChange: false, isSecret: isSecret(ref.kind) };
          return Operations.watch({
            path: pathOf(ref.kind, ref.namespace),
            watch: true,
            allowWatchBookmarks: true,
            fieldSelector: `metadata.name=${ref.name}`,
            timeoutSeconds: WATCH_SECONDS,
            resourceVersion,
          }).pipe(
            Stream.provideService(HttpClient.HttpClient, http),
            Stream.provideService(Credentials, credentials),
            // BOUNDARY: As in `ask`.
            Stream.mapError((error) => refusalOf(error, asked)),
            Stream.timeoutOrElse({
              duration: SILENT,
              orElse: () => Stream.fail(refusal("Unreachable", "it has said nothing for minutes")),
            }),
            Stream.mapEffect((line) => happened(ref.kind, line, secret)),
          );
        }),
      ),

    /** For what is not about one object, such as what the token may do. */
    ask,
    signedIn,
    /** A connection of its own, for what is no request. */
    connect: Effect.flatMap(connecting, ({ connect }) => connect),
    address,
  };
};
export type ClusterApi = ReturnType<typeof makeClusterApi>;

const NOT_UNDERSTOOD = refusal("Other", "Loft doesn't understand what the cluster says of a change");

const understood = <A>(reading: Read<A>, answer: unknown) =>
  Effect.catchTag(reading(answer), "SchemaError", () => Effect.fail(NOT_UNDERSTOOD));

const happened = Effect.fnUntraced(function* (
  kind: KindOf,
  line: unknown,
  token: Redacted.Redacted,
): Effect.fn.Return<Happened, ClusterRefusal> {
  const event = yield* understood(readEvent, line);
  switch (event.type) {
    case "ERROR": {
      const { code, message = "the watch ended" } = yield* understood(readStatus, event.object);
      return yield* refusal(
        code === 410 ? "Expired" : "Other",
        Excerpt.start(withoutToken(Excerpt.line(message), token), 500),
      );
    }
    case "BOOKMARK":
      return {
        _tag: "Still",
        resourceVersion: (yield* understood(readBookmark, event.object)).metadata.resourceVersion,
      };
    case "DELETED":
      return { _tag: "Gone" };
    case "ADDED":
    case "MODIFIED": {
      const object = takeObject(kind, event.object);
      return object === undefined ? yield* NOT_UNDERSTOOD : { _tag: "There", object };
    }
  }
});

/** What Kubernetes allows as a name of anything: none that would lead to another place in an address. */
export const isName = (name: string): boolean => /^[^/%\s]+$/.test(name) && name !== "." && name !== "..";

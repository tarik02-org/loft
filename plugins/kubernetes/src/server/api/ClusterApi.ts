import type { KubernetesOpContext } from "@distilled.cloud/kubernetes/Protocol";
import { Credentials } from "@distilled.cloud/kubernetes/Credentials";
import * as Retry from "@distilled.cloud/kubernetes/Retry";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { identity } from "effect/Function";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";

import { isSecret, nameOf, takeObject } from "../object.ts";
import type { KubeObject, Ref } from "../object.ts";
import type { Connecting } from "./connecting.ts";
import { Discovered, DISCOVERY, kindsIn } from "./discovery.ts";
import type { KindOf } from "./discovery.ts";
import { maybe } from "./maybe.ts";
import * as Operations from "./operations.ts";
import { refusal, refusalOf, saidShortly } from "./refusal.ts";
import type { ApiError, ClusterRefusal, How } from "./refusal.ts";
import { Status } from "./status.ts";

const READS = Duration.seconds(30);
const CHANGES = Duration.seconds(60);
/** A cluster ends a watch by itself then. It says something at least once a minute, also where nothing changes. */
const WATCH_SECONDS = 290;
const SILENT = Duration.minutes(3);
/** The HTTP status for a version that is too long ago. */
const GONE = 410;
/** So many of a kind come in one answer. */
const PAGE = 500;

/** By which a cluster knows what Loft has set. */
export const MANAGER = "loft";

const Listed = Schema.Struct({
  metadata: Schema.Struct({
    continue: maybe(Schema.String),
    remainingItemCount: maybe(Schema.Finite),
  }),
  items: maybe(Schema.Array(Schema.JsonObject)),
});
/** As `kubectl get` has it, for any kind: custom ones say themselves which columns they have. */
const TABLE = "application/json;as=Table;v=v1;g=meta.k8s.io";
const Row = Schema.Struct({
  cells: Schema.Array(Schema.Json),
  object: Schema.Struct({
    metadata: Schema.Struct({ name: Schema.String, namespace: maybe(Schema.String) }),
  }),
});
const Table = Schema.Struct({
  kind: Schema.Literal("Table"),
  metadata: Listed.fields.metadata,
  columnDefinitions: Schema.Array(Schema.Struct({ name: Schema.String, priority: maybe(Schema.Finite) })),
  rows: maybe(Schema.Array(Row)),
});

/** Reads what a cluster answers. */
type Read<A> = (answer: unknown) => Effect.Effect<A, Schema.SchemaError>;

const readListed = Schema.decodeUnknownEffect(Listed);
const readTable = Schema.decodeUnknownEffect(Table);
const readDiscovered = Schema.decodeUnknownOption(Discovered);
const isJsonObject = Schema.is(Schema.JsonObject);

/** A line of a watch. */
const WatchEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literals(["ADDED", "MODIFIED", "DELETED"]), object: Schema.JsonObject }),
  /** It has a version, and no name. */
  Schema.Struct({
    type: Schema.Literal("BOOKMARK"),
    object: Schema.Struct({ metadata: Schema.Struct({ resourceVersion: Schema.String }) }),
  }),
  Schema.Struct({ type: Schema.Literal("ERROR"), object: Status }),
]);
const readEvent = Schema.decodeUnknownEffect(WatchEvent);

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
  remaining: remainingItemCount,
});

const changeOf = (ref: Ref): How => ({ what: nameOf(ref), isChange: true, isSecret: isSecret(ref.kind) });

interface Reaching {
  readonly address: string;
  /** Read for each request: it may have been replaced. */
  readonly token: Effect.Effect<Redacted.Redacted, ClusterRefusal>;
  /** The connections to it, which others use too. */
  readonly connecting: Effect.Effect<Connecting, never, Scope.Scope>;
  /** What came of each request: nothing where it was answered well. */
  readonly heard: (error: ClusterRefusal | undefined) => Effect.Effect<void>;
}

/** The API of one cluster, with the token of whoever asks. */
export const makeClusterApi = ({ address, token, connecting, heard }: Reaching) => {
  const signedIn = Effect.gen(function* () {
    const { http } = yield* connecting;
    const secret = yield* token;
    const services = Context.make(HttpClient.HttpClient, http).pipe(
      Context.add(Credentials, Effect.succeed({ token: secret, apiBaseUrl: address })),
    );
    return { secret, services };
  });

  /** One request that is answered at once. */
  const ask = <A>(operation: Effect.Effect<A, ApiError, KubernetesOpContext>, how: How) =>
    Effect.gen(function* () {
      const { secret, services } = yield* signedIn;
      return yield* operation.pipe(
        // One that changed something and did not answer is not sent again: nobody knows whether it was done.
        how.isChange === true ? Retry.none : identity,
        Effect.provideContext(services),
        // BOUNDARY: Every error of the client becomes one refusal, which has nothing of the token and of Secrets.
        Effect.mapError((error) => refusalOf(error, { ...how, token: secret })),
        Effect.timeoutOrElse(
          how.isChange === true
            ? {
                duration: CHANGES,
                orElse: () =>
                  Effect.fail(
                    refusal("Unclear", `${how.what}: the cluster didn't answer in time. Look whether it was done.`),
                  ),
              }
            : { duration: READS, orElse: () => Effect.fail(refusal("Unreachable", "it doesn't answer in time")) },
        ),
      );
    }).pipe(
      Effect.scoped,
      Effect.tap(() => heard(undefined)),
      Effect.tapError(heard),
    );

  /** An answer that goes on for as long as somebody reads it. */
  const streamed = <A>(
    { secret, services }: Effect.Success<typeof signedIn>,
    answer: Stream.Stream<A, ApiError, KubernetesOpContext>,
    how: How,
  ) =>
    answer.pipe(
      Stream.provideContext(services),
      // BOUNDARY: As in `ask`.
      Stream.mapError((error) => refusalOf(error, { ...how, token: secret })),
    );

  const read = <A>(reading: Read<A>, input: Parameters<typeof Operations.read>[0], what: string) =>
    Effect.flatMap(ask(Operations.read(input), { what }), (answer) =>
      Effect.catchTag(reading(answer), "SchemaError", () =>
        Effect.fail(refusal("Other", `${what}: Loft doesn't understand the answer`)),
      ),
    );

  /** What kinds it has. */
  const kinds = Effect.gen(function* () {
    const answers = yield* Effect.forEach(
      ["api", "apis"],
      (path) => ask(Operations.read({ path, accept: DISCOVERY }), { what: "The kinds of the cluster" }),
      { concurrency: 2 },
    );
    const all = Option.all(answers.map((one) => readDiscovered(one)));
    return all._tag === "Some"
      ? all.value.flatMap(kindsIn)
      : yield* refusal("Other", "it's older than Kubernetes 1.27, which Loft needs");
  });

  const get = Effect.fn("ClusterApi.get")(function* (ref: Ref) {
    const path = pathOf(ref.kind, ref.namespace, ref.name);
    return yield* taken(ref.kind, yield* ask(Operations.read({ path }), { what: nameOf(ref) }), nameOf(ref));
  });

  const list = Effect.fn("ClusterApi.list")(function* (some: Page) {
    const { metadata, items } = yield* read(readListed, wanted(some), some.kind.plural);
    return {
      objects: (items ?? []).flatMap((item) => takeObject(some.kind, item) ?? []),
      ...further(metadata),
    };
  });

  /** All of them, or those on so many pages. */
  const listAll = Effect.fn("ClusterApi.listAll")(function* (some: Some, mostPages: number) {
    const pages = yield* Stream.paginate<string | undefined, Effect.Success<ReturnType<typeof list>>, ClusterRefusal>(
      undefined,
      (page) =>
        Effect.map(list({ ...some, limit: PAGE, page }), (found) => [[found], Option.fromUndefinedOr(found.page)]),
    ).pipe(Stream.take(mostPages), Stream.runCollect);
    return { objects: pages.flatMap(({ objects }) => objects), isCut: pages.at(-1)?.page !== undefined };
  });

  const table = Effect.fn("ClusterApi.table")(function* (some: Page) {
    const { metadata, columnDefinitions, rows } = yield* read(
      readTable,
      { ...wanted(some), accept: TABLE },
      some.kind.plural,
    );
    return { columns: columnDefinitions, rows: rows ?? [], ...further(metadata) };
  });

  /** What comes of it: how it is then. */
  const apply = Effect.fn("ClusterApi.apply")(function* (ref: Ref, { body, force, isDryRun }: Apply) {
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
  });

  const patch = Effect.fn("ClusterApi.patch")(function* (ref: Ref, { body, subresource }: Patch) {
    const path = pathOf(ref.kind, ref.namespace, ref.name, ...(subresource === undefined ? [] : [subresource]));
    yield* ask(
      Operations.patch({ path, contentType: "application/merge-patch+json", fieldManager: MANAGER, body }),
      changeOf(ref),
    );
  });

  /** Deletes the very one with this ID, and no other one that has its name by now. */
  const remove = Effect.fn("ClusterApi.remove")(function* (ref: Ref, uid: string) {
    const path = pathOf(ref.kind, ref.namespace, ref.name);
    yield* ask(
      Operations.remove({ path, body: { preconditions: { uid }, propagationPolicy: "Background" } }),
      changeOf(ref),
    );
  });

  /** A part of one that is no object of its own, such as `scale`. */
  const part = Effect.fn("ClusterApi.part")(function* <A>(ref: Ref, name: string, reading: Read<A>) {
    return yield* read(reading, { path: pathOf(ref.kind, ref.namespace, ref.name, name) }, `${name} of ${nameOf(ref)}`);
  });

  const log = Effect.fn("ClusterApi.log")(function* (pod: Ref, options: LogWanted) {
    const path = pathOf(pod.kind, pod.namespace, pod.name, "log");
    return streamed(yield* signedIn, Stream.unwrap(Operations.log({ path, ...options })), {
      what: `The log of ${nameOf(pod)}`,
    });
  }, Stream.unwrap);

  /** What becomes of one, from a version of it on. It ends after some minutes, also if nothing happened. */
  const watch = Effect.fn("ClusterApi.watch")(function* (ref: Ref, resourceVersion: string | undefined) {
    const session = yield* signedIn;
    const lines = Operations.watch({
      path: pathOf(ref.kind, ref.namespace),
      watch: true,
      allowWatchBookmarks: true,
      fieldSelector: `metadata.name=${ref.name}`,
      timeoutSeconds: WATCH_SECONDS,
      resourceVersion,
    });
    return streamed(session, lines, { what: nameOf(ref), isSecret: isSecret(ref.kind) }).pipe(
      Stream.timeoutOrElse({
        duration: SILENT,
        orElse: () => Stream.fail(refusal("Unreachable", "it has said nothing for minutes")),
      }),
      Stream.mapEffect((line) => happened(ref.kind, line, session.secret)),
    );
  }, Stream.unwrap);

  return {
    address,
    /** For what is not about one object, such as what the token may do. */
    ask,
    signedIn,
    /** A connection of its own, for what is no request. */
    connect: Effect.flatMap(connecting, ({ connect }) => connect),
    kinds,
    get,
    list,
    listAll,
    table,
    part,
    apply,
    patch,
    remove,
    log,
    watch,
  };
};
export type ClusterApi = ReturnType<typeof makeClusterApi>;

const NOT_UNDERSTOOD = refusal("Other", "Loft doesn't understand what the cluster says of a change");

const happened = Effect.fnUntraced(function* (
  kind: KindOf,
  line: unknown,
  token: Redacted.Redacted,
): Effect.fn.Return<Happened, ClusterRefusal> {
  const event = yield* Effect.catchTag(readEvent(line), "SchemaError", () => Effect.fail(NOT_UNDERSTOOD));
  switch (event.type) {
    case "ERROR": {
      const { code, message = "the watch ended" } = event.object;
      return yield* refusal(code === GONE ? "Expired" : "Other", saidShortly(message, token));
    }
    case "BOOKMARK":
      return { _tag: "Still", resourceVersion: event.object.metadata.resourceVersion };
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

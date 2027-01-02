import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { createTlsServer } from "@loft/utils/adapters/NodeHttp";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";

import type { JsonObject } from "../src/server/object.ts";
import { certificateFor } from "./certificates.ts";

// As much of an API server as Loft uses, for what a real one without nodes can't show: logs, commands, and connections that
// break. What a real one does with an apply, `apiServer.test.ts` looks at.

export const TOKEN = "eyJhbGciOiJSUzI1NiJ9.c2VjcmV0.signed";

interface Kind {
  readonly group: string;
  readonly version: string;
  readonly kind: string;
  readonly plural: string;
  readonly short?: string;
  readonly isCluster?: true;
  readonly subresources?: ReadonlyArray<string>;
}
const KINDS: ReadonlyArray<Kind> = [
  { group: "", version: "v1", kind: "Namespace", plural: "namespaces", short: "ns", isCluster: true },
  { group: "", version: "v1", kind: "Node", plural: "nodes", short: "no", isCluster: true },
  { group: "", version: "v1", kind: "Pod", plural: "pods", short: "po", subresources: ["log", "exec", "status"] },
  { group: "", version: "v1", kind: "Secret", plural: "secrets" },
  { group: "", version: "v1", kind: "ConfigMap", plural: "configmaps", short: "cm" },
  { group: "", version: "v1", kind: "Event", plural: "events", short: "ev" },
  { group: "apps", version: "v1", kind: "Deployment", plural: "deployments", short: "deploy", subresources: ["scale"] },
  { group: "apps", version: "v1", kind: "ReplicaSet", plural: "replicasets", short: "rs" },
  { group: "apps", version: "v1", kind: "StatefulSet", plural: "statefulsets", short: "sts", subresources: ["scale"] },
  ...(
    [
      ["source", "v1", "GitRepository", "gitrepositories"],
      ["source", "v1", "HelmRepository", "helmrepositories"],
      ["kustomize", "v1", "Kustomization", "kustomizations"],
      ["helm", "v2", "HelmRelease", "helmreleases"],
    ] as const
  ).map(([of, version, kind, plural]) => ({
    group: `${of}.toolkit.fluxcd.io`,
    version,
    kind,
    plural,
    subresources: ["status"],
  })),
  { group: "harbour.example", version: "v1", kind: "Cluster", plural: "clusters", subresources: ["status"] },
  { group: "pier.example", version: "v1", kind: "Cluster", plural: "clusters", subresources: ["status"] },
];

const textIn = (one: JsonObject, key: string): string => {
  const value = one[key];
  return typeof value === "string" ? value : "";
};
const isObject = (value: Schema.Json | undefined): value is JsonObject => Predicate.isReadonlyObject(value);
const readBody = Schema.decodeUnknownSync(Schema.JsonObject);
const partOf = (one: JsonObject, key: string): JsonObject => {
  const part = one[key];
  return isObject(part) ? part : {};
};
/** As a merge patch has it: `null` takes something away. */
const merged = (one: JsonObject, other: JsonObject): JsonObject => ({
  ...Object.fromEntries(Object.entries(one).filter(([key]) => other[key] !== null)),
  ...Object.fromEntries(
    Object.entries(other).flatMap(([key, value]) => {
      const before = one[key];
      return value === null ? [] : [[key, isObject(value) && isObject(before) ? merged(before, value) : value]];
    }),
  ),
});

const json = (value: unknown, status = 200) => HttpServerResponse.jsonUnsafe(value, { status });
const status = (code: number, reason: string, message: string, more: object = {}) =>
  json({ kind: "Status", apiVersion: "v1", status: "Failure", code, reason, message, ...more }, code);

const pathIn = (object: JsonObject): string => {
  const metadata = partOf(object, "metadata");
  const apiVersion = textIn(object, "apiVersion");
  const [group, of] = apiVersion.includes("/") ? apiVersion.split("/") : ["", apiVersion];
  const kind = KINDS.find((one) => one.group === group && one.kind === object["kind"]);
  return [
    ...(group === "" ? ["api"] : ["apis", group]),
    of,
    ...(kind?.isCluster === true ? [] : ["namespaces", textIn(metadata, "namespace")]),
    kind?.plural,
    textIn(metadata, "name"),
  ].join("/");
};
const isOf = (path: string, one: string): boolean => {
  const rest = path.split("/");
  // `api/v1/pods` has those of `api/v1/namespaces/shop/pods` too.
  const plural = rest.at(-1);
  const parts = one.split("/");
  return rest.includes("namespaces") && rest.at(-3) === "namespaces"
    ? one.startsWith(`${path}/`)
    : parts.at(-2) === plural && one.startsWith(`${rest.slice(0, -1).join("/")}/`);
};
const fits = (object: JsonObject, query: URLSearchParams): boolean => {
  const { name: called } = partOf(object, "metadata");
  const all = partOf(partOf(object, "metadata"), "labels");
  const about = partOf(object, "involvedObject");
  return [
    ...(query.get("labelSelector") ?? "")
      .split(",")
      .filter(Boolean)
      .map((one) => one.split("="))
      .map(([key = "", value]) => all[key] === value),
    ...(query.get("fieldSelector") ?? "")
      .split(",")
      .filter(Boolean)
      .map((one) => {
        if (one === "type!=Normal") {
          return object["type"] !== "Normal";
        }
        const [key = "", value] = one.split("=");
        return key === "metadata.name" ? called === value : about[key.replace("involvedObject.", "")] === value;
      }),
  ].every(Boolean);
};

const discovery = (isCore: boolean) => {
  const groups = Map.groupBy(
    KINDS.filter(({ group }) => (group === "") === isCore),
    ({ group }) => group,
  );
  return json({
    kind: "APIGroupDiscoveryList",
    apiVersion: "apidiscovery.k8s.io/v2",
    metadata: {},
    items: [...groups].map(([group, kinds]) => ({
      metadata: group === "" ? {} : { name: group },
      versions: [...Map.groupBy(kinds, (one) => one.version)].map(([of, all]) => ({
        version: of,
        resources: all.map(({ kind, plural, short, isCluster, subresources = [] }) => ({
          resource: plural,
          responseKind: { group, version: of, kind },
          scope: isCluster === true ? "Cluster" : "Namespaced",
          singularResource: kind.toLowerCase(),
          verbs: ["get", "list", "watch", "patch", "delete"],
          ...(short === undefined ? {} : { shortNames: [short] }),
          subresources: subresources.map((subresource) => ({ subresource, verbs: ["get"] })),
        })),
      })),
    })),
  });
};

const line = (value: object) => new TextEncoder().encode(`${JSON.stringify(value)}\n`);

interface Change {
  readonly version: number;
  readonly type: "ADDED" | "MODIFIED" | "DELETED";
  readonly path: string;
  readonly object: JsonObject;
}

/** What a container does with a command: what it prints, and how it ends. */
export interface Run {
  readonly stdout?: string;
  readonly stderr?: string;
  /** Without it, the connection breaks off before its end. */
  readonly exitCode?: number;
  /** What the cluster says at the end, in place of an exit code. `$SENT` stands for the token, written as JSON may be. */
  readonly failure?: string;
  /** It goes on and on. */
  readonly isEndless?: true;
}

/** A cluster that answers until the scope closes. */
export const fakeCluster = Effect.fnUntraced(function* (
  of: { readonly name: string; readonly type: "dns" | "ip" } = { name: "127.0.0.1", type: "ip" },
) {
  const objects = new Map<string, JsonObject>();
  const changes: Array<Change> = [];
  const live = yield* PubSub.unbounded<Change>();
  let version = 100;
  let watching = 0;
  /** All versions before it are forgotten. */
  let oldest = 0;
  let cut = yield* Deferred.make<void>();

  const fake = {
    /** Each request, as `GET api/v1/pods?limit=5`. */
    requests: Array<string>(),
    /** What was sent with changes. */
    sent: Array<{ readonly path: string; readonly query: string; readonly body: JsonObject }>(),
    /** By what its path has in it: refuses it so. Some answer with what they were sent, which `$SENT` stands for. */
    refuses: new Map<string, readonly [code: number, reason: string, message: string]>(),
    /** Does what is asked at these paths, and breaks off without a word. */
    breaks: new Set<string>(),
    /** By `<pod>/<container>`, and `previous` before it for the one before. */
    logs: new Map<string, string>(),
    /** What comes of it while somebody waits. */
    follows: new Map<string, Stream.Stream<string>>(),
    runs: new Map<string, Run>(),
    /** Each command that was run. */
    ran: Array<ReadonlyArray<string>>(),
    /** What a watch says as it fails, if there is any. `$SENT` stands for what it was sent. */
    watchFails: Array<string>(),
    /** What the token may not do, by `verb resource`. */
    forbids: new Set<string>(),
  };

  const store = (type: Change["type"], path: string, object: JsonObject) =>
    Effect.suspend(() => {
      version += 1;
      const kept = merged(object, { metadata: { resourceVersion: String(version) } });
      if (type === "DELETED") {
        objects.delete(path);
      } else {
        objects.set(path, kept);
      }
      const change = { version, type, path, object: kept };
      changes.push(change);
      return Effect.as(PubSub.publish(live, change), kept);
    });
  /** As it is from now on. Its `generation` goes up with its `spec`, as in a real one. */
  const put = (object: JsonObject) =>
    Effect.suspend(() => {
      const path = pathIn(object);
      const before = objects.get(path);
      const { uid, generation } = partOf(before ?? {}, "metadata");
      const isSame = JSON.stringify(before?.["spec"]) === JSON.stringify(object["spec"]);
      const own = {
        uid: uid ?? crypto.randomUUID(),
        generation: before === undefined ? 1 : Number(generation) + (isSame ? 0 : 1),
        creationTimestamp: partOf(before ?? {}, "metadata")["creationTimestamp"] ?? "2026-12-31T09:00:00Z",
      };
      return store(
        before === undefined ? "ADDED" : "MODIFIED",
        path,
        merged(object, { metadata: { ...own, ...partOf(object, "metadata") } }),
      );
    });
  const take = (object: JsonObject) =>
    Effect.suspend(() => {
      const path = pathIn(object);
      return store("DELETED", path, objects.get(path) ?? object);
    });

  const listed = (path: string, query: URLSearchParams, isTable: boolean) => {
    const all = [...objects]
      .filter(([one, object]) => isOf(path, one) && fits(object, query))
      .toSorted(([one], [other]) => one.localeCompare(other))
      .map(([, object]) => object);
    const from = Number(query.get("continue") ?? 0);
    const to = from + Number(query.get("limit") ?? 500);
    const metadata = {
      resourceVersion: String(version),
      ...(to < all.length ? { continue: String(to), remainingItemCount: all.length - to } : {}),
    };
    const some = all.slice(from, to);
    return json(
      isTable
        ? {
            kind: "Table",
            metadata,
            columnDefinitions: [
              { name: "Name", priority: 0 },
              { name: "Status", priority: 0 },
              { name: "Node", priority: 1 },
            ],
            rows: some.map((object) => ({
              cells: [partOf(object, "metadata")["name"], partOf(object, "status")["phase"] ?? "", "mars"],
              object: { kind: "PartialObjectMetadata", metadata: partOf(object, "metadata") },
            })),
          }
        : // Those of a list do not say what they are.
          { metadata, items: some.map(({ kind: _kind, apiVersion: _apiVersion, ...rest }) => rest) },
    );
  };

  const watched = (path: string, query: URLSearchParams) => {
    const [failure] = fake.watchFails;
    if (failure !== undefined) {
      const message = failure.replace("$SENT", `Bearer ${TOKEN}`);
      return HttpServerResponse.stream(
        Stream.succeed(line({ type: "ERROR", object: { kind: "Status", code: 500, message } })),
      );
    }
    const from = Number(query.get("resourceVersion") ?? version);
    if (from < oldest) {
      return HttpServerResponse.stream(
        Stream.succeed(
          line({ type: "ERROR", object: { kind: "Status", code: 410, message: "too old resource version" } }),
        ),
      );
    }
    const isMeant = (one: Change) => one.version > from && isOf(path, one.path) && fits(one.object, query);
    const told = new Set<number>();
    const body = Stream.unwrap(
      Effect.gen(function* () {
        const coming = yield* PubSub.subscribe(live);
        watching += 1;
        yield* Effect.addFinalizer(() => Effect.sync(() => void (watching -= 1)));
        return Stream.concat(Stream.fromIterable(changes.slice()), Stream.fromSubscription(coming)).pipe(
          Stream.filter((one) => isMeant(one) && !told.has(one.version)),
          Stream.map((one) => {
            told.add(one.version);
            return line({ type: one.type, object: one.object });
          }),
          Stream.interruptWhen(Effect.andThen(Deferred.await(cut), Effect.fail("cut"))),
        );
      }),
    );
    return HttpServerResponse.stream(body);
  };

  const executed = Effect.fnUntraced(function* (request: HttpServerRequest.HttpServerRequest, query: URLSearchParams) {
    const command = query.getAll("command");
    const run = fake.runs.get(command.join(" ")) ?? { exitCode: 0 };
    fake.ran.push(command);
    const socket = yield* request.upgrade;
    const { write } = yield* socket.writer;
    const { pull } = yield* socket.reader;
    const say = (channel: number, text: string) =>
      write(Buffer.concat([Buffer.from([channel]), Buffer.from(text, "utf8")]));
    yield* run.stdout === undefined ? Effect.void : say(1, run.stdout);
    yield* run.stderr === undefined ? Effect.void : say(2, run.stderr);
    if (run.isEndless === true) {
      yield* Effect.ignore(Effect.forever(pull));
    } else if (run.failure !== undefined) {
      const escaped = `\\u${TOKEN.charCodeAt(0).toString(16).padStart(4, "0")}${TOKEN.slice(1)}`;
      yield* say(3, JSON.stringify({ status: "Failure", message: run.failure }).replace("$SENT", escaped));
    } else if (run.exitCode !== undefined) {
      const code = String(run.exitCode);
      yield* say(
        3,
        JSON.stringify(
          run.exitCode === 0
            ? { status: "Success" }
            : {
                status: "Failure",
                reason: "NonZeroExitCode",
                message: `command terminated with exit code ${code}`,
                details: { causes: [{ reason: "ExitCode", message: code }] },
              },
        ),
      );
    }
    return HttpServerResponse.empty();
  });

  const logged = (path: string, query: URLSearchParams) => {
    const key = `${path.split("/").at(-2)}/${query.get("container")}`;
    const text = fake.logs.get(query.get("previous") === "true" ? `previous ${key}` : key);
    if (text === undefined) {
      return status(400, "BadRequest", `container "${query.get("container")}" in pod is waiting to start`);
    }
    const lines = text.split("\n").slice(-Number(query.get("tailLines") ?? 0) - 1);
    const begin = Stream.succeed(lines.join("\n"));
    const all = query.get("follow") === "true" ? Stream.concat(begin, fake.follows.get(key) ?? Stream.empty) : begin;
    return HttpServerResponse.stream(Stream.encodeText(all), { contentType: "text/plain" });
  };

  const changed = Effect.fnUntraced(function* (method: string, path: string, query: URLSearchParams, body: JsonObject) {
    fake.sent.push({ path, query: query.toString(), body });
    const part = path.endsWith("/scale") ? "scale" : undefined;
    const at = part === undefined ? path : path.slice(0, -"/scale".length);
    const before = objects.get(at);
    const own = partOf(before ?? {}, "metadata");
    const { uid, resourceVersion } = { ...partOf(body, "metadata"), ...partOf(body, "preconditions") };
    if (
      (uid !== undefined && uid !== own["uid"]) ||
      // A real one makes what is not there, whatever version was meant.
      (before !== undefined && resourceVersion !== undefined && resourceVersion !== own["resourceVersion"])
    ) {
      return status(409, "Conflict", "the object has been modified; please apply your changes to the latest version");
    }
    if (method === "DELETE") {
      yield* before === undefined ? Effect.void : take(before);
      return before === undefined ? status(404, "NotFound", "not found") : json({ kind: "Status", status: "Success" });
    }
    const next = merged(before ?? {}, body);
    // A real one keeps those of `stringData` in `data`.
    const texts = partOf(next, "stringData");
    const values = Object.keys(texts).map((key) => [key, Buffer.from(textIn(texts, key)).toString("base64")]);
    const kept =
      values.length === 0
        ? next
        : merged(next, { stringData: null, data: { ...partOf(next, "data"), ...Object.fromEntries(values) } });
    if (query.get("dryRun") === "All") {
      return json(merged(kept, { metadata: { uid: own["uid"] ?? "dry-run", resourceVersion: String(version) } }));
    }
    return json(yield* put(kept));
  });

  const answer = Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const { method, headers } = request;
    const url = new URL(request.url, "https://cluster");
    const [path, query] = [decodeURIComponent(url.pathname.slice(1)), url.searchParams];
    fake.requests.push(`${method} ${path}${decodeURIComponent(url.search)}`);

    const refused = [...fake.refuses].find(([part]) => `${method} ${path}`.includes(part))?.[1];
    if (refused !== undefined) {
      const [code, reason, message] = refused;
      return status(code, reason, message.replace("$SENT", headers["authorization"] ?? ""));
    }
    if (headers["authorization"] !== `Bearer ${TOKEN}`) {
      return status(401, "Unauthorized", "Unauthorized");
    }
    if (path === "api" || path === "apis") {
      return discovery(path === "api");
    }
    if (path.endsWith("/selfsubjectreviews")) {
      return json({ status: { userInfo: { username: "system:serviceaccount:loft:loft" } } }, 201);
    }
    const body = method === "GET" ? {} : readBody(yield* request.json);
    if (path.endsWith("/selfsubjectaccessreviews")) {
      const wanted = partOf(partOf(body, "spec"), "resourceAttributes");
      const resource = [textIn(wanted, "resource"), textIn(wanted, "subresource")].filter(Boolean).join("/");
      const asked = `${textIn(wanted, "verb")} ${resource}`;
      return json({ status: { allowed: !fake.forbids.has(asked) } }, 201);
    }
    if (method !== "GET") {
      const done = yield* changed(method, path, query, body);
      if ([...fake.breaks].some((part) => path.includes(part)) && query.get("dryRun") === null) {
        return HttpServerResponse.stream(Stream.fail(new Error("broken off")));
      }
      return done;
    }
    if (path.endsWith("/exec")) {
      return yield* executed(request, query);
    }
    if (path.endsWith("/log")) {
      return logged(path, query);
    }
    if (path.endsWith("/scale")) {
      return json({ kind: "Scale", spec: partOf(objects.get(path.slice(0, -"/scale".length)) ?? {}, "spec") });
    }
    const one = objects.get(path);
    if (one !== undefined) {
      return json(one);
    }
    if (!KINDS.some(({ plural }) => path.endsWith(`/${plural}`))) {
      return status(404, "NotFound", `"${path.split("/").at(-1)}" not found`);
    }
    return query.get("watch") === "true"
      ? watched(path, query)
      : listed(path, query, (headers["accept"] ?? "").includes("as=Table"));
  }).pipe(Effect.scoped);

  const { cert, key } = yield* certificateFor(of.type, of.name);
  const services = yield* Layer.build(
    NodeHttpServer.layer(() => createTlsServer({ cert, key }), { port: 0, host: "127.0.0.1" }),
  );
  const server = Context.get(services, HttpServer.HttpServer);
  yield* server.serve(answer);
  const port = "port" in server.address ? server.address.port : 0;

  return Object.assign(fake, {
    at: { address: `https://127.0.0.1:${port}`, ca: cert, token: TOKEN },
    port,
    put,
    take,
    /** How many watches are open now. */
    watching: () => watching,
    of: (object: JsonObject) => objects.get(pathIn(object)),
    /** Breaks off all watches that are open. */
    cut: Effect.suspend(() => {
      const before = cut;
      cut = Deferred.makeUnsafe<void>();
      return Deferred.succeed(before, undefined);
    }),
    /** Forgets what was before now. */
    forget: Effect.sync(() => {
      oldest = version;
    }),
  });
});
export type FakeCluster = Effect.Success<ReturnType<typeof fakeCluster>>;

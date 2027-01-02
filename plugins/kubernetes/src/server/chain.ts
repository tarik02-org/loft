import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { ClusterRefusal } from "./api/refusal.ts";
import type { Reached } from "./Clusters.ts";
import { applierOf, originOf, sourceOf } from "./flux.ts";
import { healthOf, isSuspended } from "./health.ts";
import type { Health } from "./health.ts";
import { nameOf, refOfObject } from "./object.ts";
import type { KubeObject, Named, Ref } from "./object.ts";

// From something up to who made it: the owners that Kubernetes knows, then what of Flux has applied them, and where it
// has that from.

/** So many steps are looked at. Nothing real has more. */
const MOST = 12;

export const StateName = Schema.Literals(["ready", "progressing", "failed", "unknown"]);
export const Said = {
  state: StateName,
  reason: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
};
const STATES = { Ready: "ready", Progressing: "progressing", Failed: "failed", Unknown: "unknown" } as const;
export const saidOf = (health: Health) => ({
  state: STATES[health._tag],
  ...(health._tag === "Progressing" || health._tag === "Failed"
    ? { reason: health.reason, ...(health.message === "" ? {} : { message: health.message }) }
    : {}),
});

const Found = {
  /** `shop/Deployment/web` */
  resource: Schema.String,
  ...Said,
  suspended: Schema.optionalKey(Schema.Literal(true)),
  /** Why nothing is known of it. */
  notRead: Schema.optionalKey(Schema.String),
};
const Source = Schema.Struct({
  ...Found,
  url: Schema.optionalKey(Schema.String),
  revision: Schema.optionalKey(Schema.String),
  /** The folder, or the chart. */
  path: Schema.optionalKey(Schema.String),
});
/** One of a chain, as agents read it. */
export const Link = Schema.Struct({
  ...Found,
  /** Of Flux: where it has from what it applies. */
  source: Schema.optionalKey(Source),
});
export type Link = typeof Link.Type;

/** One of a chain. */
export interface Above {
  readonly named: Named;
  readonly link: Link;
  /** What of Flux it applies from. */
  readonly source: Named | undefined;
}

/** Reads each once, however many lead to it. */
export const makeReading = ({ api, kinds }: Reached) => {
  const read = new Map<string, Effect.Effect<KubeObject, ClusterRefusal>>();

  const get = Effect.fnUntraced(function* (ref: Ref) {
    const key = nameOf(ref);
    const known = read.get(key) ?? (yield* Effect.cached(api.get(ref)));
    read.set(key, known);
    return yield* known;
  });

  /** For one that is there already. */
  const put = (object: KubeObject) => {
    read.set(nameOf(refOfObject(object)), Effect.succeed(object));
  };

  /** One that another names, in whichever version the cluster has it. */
  const refOf = ({ kind: { group, kind }, name, namespace }: Named) =>
    Effect.map(kinds, (all): Ref | undefined => {
      const found = all.find((one) => one.group === group && one.kind === kind);
      return found && { kind: found, name, namespace: found.isNamespaced ? namespace : undefined };
    });

  return { get, put, refOf };
};
export type Reading = ReturnType<typeof makeReading>;

/** What made it, as Kubernetes or Flux says it. */
const makerOf = ({ head }: KubeObject): Named | undefined => {
  const owners = head.ownerReferences ?? [];
  const owner = owners.find(({ controller }) => controller === true) ?? owners[0];
  if (owner === undefined) {
    return applierOf(head);
  }
  const { apiVersion, kind, name } = owner;
  const group = apiVersion.includes("/") ? apiVersion.slice(0, apiVersion.indexOf("/")) : "";
  return { kind: { group, kind }, name, namespace: head.namespace };
};

interface Seen {
  readonly named: Named;
  /** Nothing where it could not be read. */
  readonly object: KubeObject | undefined;
  readonly link: Omit<Link, "source">;
}
const seenAt = Effect.fnUntraced(function* (reading: Reading, named: Named, now: number) {
  const unread = (notRead: string): Seen => ({
    named,
    object: undefined,
    link: { resource: nameOf(named), state: "unknown", notRead },
  });
  return yield* Effect.gen(function* (): Effect.fn.Return<Seen, ClusterRefusal> {
    const ref = yield* reading.refOf(named);
    if (ref === undefined) {
      return unread("The cluster has no such kind");
    }
    const object = yield* reading.get(ref);
    return {
      named: ref,
      object,
      link: {
        resource: nameOf(ref),
        ...saidOf(healthOf(object, now)),
        ...(isSuspended(object) ? { suspended: true as const } : {}),
      },
    };
  }).pipe(Effect.catchTag("ClusterRefusal", ({ detail }) => Effect.succeed(unread(detail))));
});

const sourceAt = Effect.fnUntraced(function* (reading: Reading, object: KubeObject, now: number) {
  const from = sourceOf(object);
  if (from === undefined) {
    return undefined;
  }
  const { object: source, link } = yield* seenAt(reading, from.source, now);
  const { url, revision } = source === undefined ? {} : originOf(source);
  return {
    named: from.source,
    link: {
      ...link,
      ...(url === undefined ? {} : { url }),
      ...(revision === undefined ? {} : { revision }),
      ...(from.path === undefined ? {} : { path: from.path }),
    },
  };
});

/** One of a Deployment says nothing that this doesn't. */
const isBetween = ({ kind, head }: KubeObject): boolean =>
  kind.kind === "ReplicaSet" && (head.ownerReferences ?? []).length > 0;

/** All above one, the nearest first. */
export const chainOf = Effect.fn("chainOf")(function* (reading: Reading, object: KubeObject, now: number) {
  const all: Array<Above> = [];
  const met = new Set([nameOf(refOfObject(object))]);
  let next = makerOf(object);
  while (next !== undefined && all.length < MOST && !met.has(nameOf(next))) {
    met.add(nameOf(next));
    const { named, object: above, link } = yield* seenAt(reading, next, now);
    if (above === undefined || !isBetween(above)) {
      const source = above && (yield* sourceAt(reading, above, now));
      all.push({ named, link: { ...link, ...(source && { source: source.link }) }, source: source?.named });
    }
    next = above && makerOf(above);
  }
  return all;
});

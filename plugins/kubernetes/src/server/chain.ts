import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { fullNameOf } from "./api/discovery.ts";
import type { ClusterRefusal } from "./api/refusal.ts";
import type { Reached } from "./Clusters.ts";
import { applierOf, originOf, sourceOf } from "./flux.ts";
import type { Named } from "./flux.ts";
import { healthOf, isSuspended } from "./health.ts";
import type { Health } from "./health.ts";
import { nameOf } from "./object.ts";
import type { KubeObject, Ref } from "./object.ts";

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
};
export const Link = Schema.Struct({
  ...Found,
  /** Why nothing is known of it. */
  notRead: Schema.optionalKey(Schema.String),
  /** Of Flux: where it has from what it applies. */
  source: Schema.optionalKey(
    Schema.Struct({
      ...Found,
      notRead: Schema.optionalKey(Schema.String),
      url: Schema.optionalKey(Schema.String),
      revision: Schema.optionalKey(Schema.String),
      /** The folder, or the chart. */
      path: Schema.optionalKey(Schema.String),
    }),
  ),
});
export type Link = typeof Link.Type;

/** Reads each once, however many lead to it. */
export const makeReading = ({ api, kinds }: Reached) => {
  const read = new Map<string, Effect.Effect<KubeObject, ClusterRefusal>>();
  return {
    get: Effect.fnUntraced(function* (ref: Ref) {
      const key = nameOf(ref);
      const known = read.get(key);
      if (known !== undefined) {
        return yield* known;
      }
      const once = yield* Effect.cached(api.get(ref));
      read.set(key, once);
      return yield* once;
    }),
    /** For one that is there already. */
    put: (ref: Ref, object: KubeObject) => {
      read.set(nameOf(ref), Effect.succeed(object));
    },
    /** One that a manifest names, in whichever version the cluster has it. */
    refOf: ({ group, kind, name, namespace }: Named) =>
      Effect.map(kinds, (all): Ref | undefined => {
        const found = all.find((one) => one.group === group && one.kind === kind);
        return found && { kind: found, name, namespace: found.isNamespaced ? namespace : undefined };
      }),
  };
};
export type Reading = ReturnType<typeof makeReading>;

/** What made it, as Kubernetes or Flux says it. */
const makerOf = ({ head }: KubeObject): Named | undefined => {
  const owners = head.ownerReferences ?? [];
  const owner = owners.find(({ controller }) => controller === true) ?? owners[0];
  if (owner === undefined) {
    return applierOf(head);
  }
  const [group = "", version] = owner.apiVersion.split("/");
  return { group: version === undefined ? "" : group, kind: owner.kind, name: owner.name, namespace: head.namespace };
};

const writtenAs = ({ namespace, group, kind, name }: Named) =>
  [...(namespace === undefined ? [] : [namespace]), fullNameOf({ group, kind }), name].join("/");

interface Seen {
  readonly object: KubeObject | undefined;
  readonly link: Omit<Link, "source">;
}
const seenAt = Effect.fnUntraced(function* (reading: Reading, named: Named, now: number): Effect.fn.Return<Seen> {
  const unread = (notRead: string): Seen => ({
    object: undefined,
    link: { resource: writtenAs(named), state: "unknown", notRead },
  });
  return yield* Effect.gen(function* () {
    const ref = yield* reading.refOf(named);
    if (ref === undefined) {
      return unread("The cluster has no such kind");
    }
    const object = yield* reading.get(ref);
    return {
      object,
      link: {
        resource: nameOf(ref),
        ...saidOf(healthOf(object, now)),
        ...(isSuspended(object) ? { suspended: true as const } : {}),
      },
    };
  }).pipe(Effect.catchTag("ClusterRefusal", ({ detail }) => Effect.succeed(unread(detail))));
});

/** All above one, the nearest first. */
export const chainOf = Effect.fn("chainOf")(function* (reading: Reading, object: KubeObject, now: number) {
  const links: Array<Link> = [];
  const met = new Set([nameOf({ kind: object.kind, name: object.head.name, namespace: object.head.namespace })]);
  let next = makerOf(object);
  while (next !== undefined && links.length < MOST && !met.has(writtenAs(next))) {
    met.add(writtenAs(next));
    const { object: above, link } = yield* seenAt(reading, next, now);
    const from = above === undefined ? undefined : sourceOf(above);
    const source = from === undefined ? undefined : yield* seenAt(reading, from.source, now);
    // One of a Deployment says nothing that this doesn't.
    const isBetween = above?.kind.kind === "ReplicaSet" && (above.head.ownerReferences ?? []).length > 0;
    links.push(
      ...(isBetween
        ? []
        : [
            {
              ...link,
              ...(source === undefined
                ? {}
                : {
                    source: {
                      ...source.link,
                      ...(source.object === undefined ? {} : originOf(source.object)),
                      ...(from?.path === undefined ? {} : { path: from.path }),
                    },
                  }),
            },
          ]),
    );
    next = above === undefined ? undefined : makerOf(above);
  }
  return links;
});

/** What of Flux has applied it, or what owns it; nothing where nobody undoes what is changed there. */
export const managerIn = (links: ReadonlyArray<Link>): Link | undefined =>
  links.find(({ source }) => source !== undefined);

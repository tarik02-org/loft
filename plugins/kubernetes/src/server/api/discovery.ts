import * as Schema from "effect/Schema";

import { maybe } from "./maybe.ts";

// What kinds a cluster has, built in and custom ones alike, as it says itself.

/** From Kubernetes 1.27 on, one answer has all kinds of all groups. */
export const DISCOVERY =
  "application/json;g=apidiscovery.k8s.io;v=v2;as=APIGroupDiscoveryList,application/json;g=apidiscovery.k8s.io;v=v2beta1;as=APIGroupDiscoveryList";

const Words = maybe(Schema.Array(Schema.String));
const Resource = Schema.Struct({
  resource: Schema.String,
  responseKind: maybe(Schema.Struct({ kind: Schema.String })),
  scope: maybe(Schema.String),
  singularResource: maybe(Schema.String),
  verbs: Words,
  shortNames: Words,
  subresources: maybe(Schema.Array(Schema.Struct({ subresource: Schema.String }))),
});
const Version = Schema.Struct({ version: Schema.String, resources: maybe(Schema.Array(Resource)) });
const Group = Schema.Struct({
  metadata: Schema.Struct({ name: maybe(Schema.String) }),
  versions: Schema.Array(Version),
});
export const Discovered = Schema.Struct({
  kind: Schema.Literal("APIGroupDiscoveryList"),
  items: Schema.Array(Group),
});
type Discovered = typeof Discovered.Type;

/** A kind of a cluster, in one of its versions. */
export interface KindOf {
  /** Empty for those that were there first, such as pods. */
  readonly group: string;
  readonly version: string;
  readonly kind: string;
  readonly plural: string;
  /** All others that it is called by. */
  readonly names: ReadonlyArray<string>;
  readonly isNamespaced: boolean;
  readonly verbs: ReadonlySet<string>;
  readonly subresources: ReadonlySet<string>;
}

const kindOf = (
  group: string,
  version: string,
  { resource, responseKind, scope, singularResource, verbs, shortNames = [], subresources = [] }: typeof Resource.Type,
): KindOf | undefined =>
  responseKind && {
    group,
    version,
    kind: responseKind.kind,
    plural: resource,
    names: [singularResource ?? "", ...shortNames].filter((name) => name !== ""),
    isNamespaced: scope === "Namespaced",
    verbs: new Set(verbs),
    subresources: new Set(subresources.map(({ subresource }) => subresource)),
  };

/** All of them, each group with the version that the cluster prefers first. */
export const kindsIn = ({ items }: Discovered): ReadonlyArray<KindOf> =>
  items.flatMap(({ metadata: { name: group = "" }, versions }) =>
    versions.flatMap(({ version, resources = [] }) =>
      resources.flatMap((resource) => kindOf(group, version, resource) ?? []),
    ),
  );

/** Each in the version that its group prefers. */
export const preferred = (kinds: ReadonlyArray<KindOf>): ReadonlyArray<KindOf> =>
  [...Map.groupBy(kinds, ({ group, kind }) => `${group}/${kind}`).values()].flatMap(([first]) => first ?? []);

/** One of those that come with Kubernetes. */
export const isBuiltIn = ({ group }: Pick<KindOf, "group">): boolean =>
  !group.includes(".") || group.endsWith(".k8s.io");

/** `Deployment`, and `HelmRelease.helm.toolkit.fluxcd.io` for a custom one: others may have a kind of the same name. */
export const fullNameOf = (one: Pick<KindOf, "group" | "kind">): string =>
  isBuiltIn(one) ? one.kind : `${one.kind}.${one.group}`;

const isCalled =
  (name: string) =>
  ({ kind, plural, names }: KindOf): boolean =>
    [kind, plural, ...names].some((one) => one.toLowerCase() === name);

/** Those that are meant by `deploy`, `Deployment`, `deployments.apps`: one of each group, in the version it prefers. */
export function meantBy(all: ReadonlyArray<KindOf>, word: string): ReadonlyArray<KindOf> {
  const [name = "", ...rest] = word.toLowerCase().split(".");
  const group = rest.join(".");
  const found = all.filter(isCalled(name)).filter((one) => rest.length === 0 || one.group === group);
  const byGroup = [...Map.groupBy(found, (one) => one.group).values()].flatMap(([first]) => first ?? []);
  // `events` are in two groups of Kubernetes, and are the same there.
  const builtIn = byGroup.find(isBuiltIn);
  return builtIn === undefined ? byGroup : [builtIn];
}

/** The one that a manifest names. */
export const ofManifest = (all: ReadonlyArray<KindOf>, apiVersion: string, kind: string): KindOf | undefined => {
  const [group, version] = apiVersion.includes("/") ? apiVersion.split("/") : ["", apiVersion];
  return all.find((one) => one.group === group && one.version === version && one.kind === kind);
};

/** Names that are like one that there is not. */
export const similarTo = (all: ReadonlyArray<KindOf>, word: string): ReadonlyArray<string> => {
  const [name = ""] = word.toLowerCase().split(".");
  const stem = name.replace(/s$/, "");
  return [
    ...new Set(
      all.filter(({ kind, plural }) => `${kind} ${plural}`.toLowerCase().includes(stem)).map((one) => fullNameOf(one)),
    ),
  ].slice(0, 10);
};

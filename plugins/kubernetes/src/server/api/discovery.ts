import * as Schema from "effect/Schema";

// What kinds a cluster has, built in and custom ones alike, as it says itself.

/** From Kubernetes 1.27 on, one answer has all kinds of all groups. */
export const DISCOVERY =
  "application/json;g=apidiscovery.k8s.io;v=v2;as=APIGroupDiscoveryList,application/json;g=apidiscovery.k8s.io;v=v2beta1;as=APIGroupDiscoveryList";

const Words = Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String)));
const Resource = Schema.Struct({
  resource: Schema.String,
  responseKind: Schema.optionalKey(Schema.NullOr(Schema.Struct({ kind: Schema.String }))),
  scope: Schema.optionalKey(Schema.String),
  singularResource: Schema.optionalKey(Schema.String),
  verbs: Words,
  shortNames: Words,
  subresources: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.Struct({ subresource: Schema.String })))),
});
export const Discovered = Schema.Struct({
  kind: Schema.Literal("APIGroupDiscoveryList"),
  items: Schema.Array(
    Schema.Struct({
      metadata: Schema.Struct({ name: Schema.optionalKey(Schema.String) }),
      versions: Schema.Array(
        Schema.Struct({
          version: Schema.String,
          resources: Schema.optionalKey(Schema.NullOr(Schema.Array(Resource))),
        }),
      ),
    }),
  ),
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

/** All of them, each group with the version that the cluster prefers first. */
export const kindsIn = ({ items }: Discovered): ReadonlyArray<KindOf> =>
  items.flatMap(({ metadata: { name: group = "" }, versions }) =>
    versions.flatMap(({ version, resources }) =>
      (resources ?? []).flatMap(
        ({ resource, responseKind, scope, singularResource = "", verbs, shortNames, subresources }) =>
          responseKind === undefined || responseKind === null
            ? []
            : [
                {
                  group,
                  version,
                  kind: responseKind.kind,
                  plural: resource,
                  names: [singularResource, ...(shortNames ?? [])].filter((name) => name !== ""),
                  isNamespaced: scope === "Namespaced",
                  verbs: new Set(verbs),
                  subresources: new Set((subresources ?? []).map(({ subresource }) => subresource)),
                },
              ],
      ),
    ),
  );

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
  const byGroup = [...new Map(found.toReversed().map((one) => [one.group, one])).values()].toReversed();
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

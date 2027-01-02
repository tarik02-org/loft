import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { KindOf } from "./api/discovery.ts";
import type { Head, KubeObject } from "./object.ts";

// What Loft knows of Flux beyond what all kinds have: who applied something, from where, and how one asks it to look again.

export const isFlux = ({ group }: Pick<KindOf, "group">): boolean => group.endsWith(".toolkit.fluxcd.io");

/** One that another names, by what stands in its manifest. */
export interface Named {
  readonly group: string;
  readonly kind: string;
  readonly namespace: string | undefined;
  readonly name: string;
}

const APPLIERS = [
  { kind: "HelmRelease", group: "helm.toolkit.fluxcd.io" },
  { kind: "Kustomization", group: "kustomize.toolkit.fluxcd.io" },
];

/** What of Flux has applied it, by the labels that Flux puts on all that it applies. */
export const applierOf = ({ labels }: Pick<Head, "labels">): Named | undefined =>
  APPLIERS.flatMap(({ kind, group }): ReadonlyArray<Named> => {
    const [name, namespace] = [labels?.[`${group}/name`], labels?.[`${group}/namespace`]];
    return name === undefined || namespace === undefined ? [] : [{ kind, group, name, namespace }];
  })[0];

const SourceRef = Schema.Struct({
  kind: Schema.String,
  name: Schema.String,
  namespace: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
const Applier = Schema.Struct({
  spec: Schema.Struct({
    path: Schema.optionalKey(Schema.NullOr(Schema.String)),
    sourceRef: Schema.optionalKey(SourceRef),
    chartRef: Schema.optionalKey(Schema.NullOr(SourceRef)),
    chart: Schema.optionalKey(
      Schema.NullOr(
        Schema.Struct({
          spec: Schema.Struct({
            chart: Schema.String,
            version: Schema.optionalKey(Schema.NullOr(Schema.String)),
            sourceRef: SourceRef,
          }),
        }),
      ),
    ),
  }),
});
const applierIn = Schema.decodeUnknownOption(Applier);

/** Where a HelmRelease or a Kustomization has from what it applies. */
export interface SourceOf {
  readonly source: Named;
  /** The folder in it, or the chart. */
  readonly path: string | undefined;
}
export const sourceOf = ({ kind, head, raw }: KubeObject): SourceOf | undefined => {
  const spec = isFlux(kind) ? Option.getOrUndefined(applierIn(raw))?.spec : undefined;
  const ref = spec?.sourceRef ?? spec?.chartRef ?? spec?.chart?.spec.sourceRef;
  if (ref === undefined) {
    return undefined;
  }
  const chart = spec?.chart?.spec;
  const path =
    chart === undefined
      ? (spec?.path ?? undefined)
      : [chart.chart, ...(chart.version === undefined || chart.version === null ? [] : [chart.version])].join(" ");
  const group = "source.toolkit.fluxcd.io";
  return { source: { group, kind: ref.kind, name: ref.name, namespace: ref.namespace ?? head.namespace }, path };
};

const Source = Schema.Struct({
  spec: Schema.Struct({
    url: Schema.optionalKey(Schema.String),
    ref: Schema.optionalKey(Schema.NullOr(Schema.Struct({ branch: Schema.optionalKey(Schema.String) }))),
  }),
  status: Schema.optionalKey(
    Schema.Struct({
      artifact: Schema.optionalKey(Schema.NullOr(Schema.Struct({ revision: Schema.optionalKey(Schema.String) }))),
    }),
  ),
});
const sourceIn = Schema.decodeUnknownOption(Source);
/** Where a source is, without what one may sign in with there, and what Flux has of it. */
export const originOf = ({ raw }: KubeObject) => {
  const found = Option.getOrUndefined(sourceIn(raw));
  const url = found?.spec.url;
  return {
    ...(url === undefined ? {} : { url: url.replace(/\/\/[^/@]*:[^/@]*@/, "//") }),
    ...(found?.status?.artifact?.revision === undefined ? {} : { revision: found.status.artifact.revision }),
  };
};

/** What one sets to have Flux look at it now. */
export const askedNow = (at: string) => ({
  metadata: { annotations: { "reconcile.fluxcd.io/requestedAt": at } },
});

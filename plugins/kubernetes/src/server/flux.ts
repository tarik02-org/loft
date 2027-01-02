import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { maybe } from "./api/maybe.ts";
import type { Head, KubeObject, Named } from "./object.ts";

// What Loft knows of Flux beyond what all kinds have: who applied something, from where, and how one asks it to look again.

export const isFlux = ({ group }: Pick<Named["kind"], "group">): boolean => group.endsWith(".toolkit.fluxcd.io");

const SOURCES = "source.toolkit.fluxcd.io";
const APPLIERS: ReadonlyArray<Named["kind"]> = [
  { kind: "HelmRelease", group: "helm.toolkit.fluxcd.io" },
  { kind: "Kustomization", group: "kustomize.toolkit.fluxcd.io" },
];

/** What of Flux has applied it, by the labels that Flux puts on all that it applies. */
export const applierOf = ({ labels = {} }: Pick<Head, "labels">): Named | undefined =>
  APPLIERS.flatMap((kind): ReadonlyArray<Named> => {
    const [name, namespace] = [labels[`${kind.group}/name`], labels[`${kind.group}/namespace`]];
    return name === undefined || namespace === undefined ? [] : [{ kind, name, namespace }];
  })[0];

/** A chart is somebody else's, and its values are in what applies the release. All other sources one can change. */
export const isChart = ({ kind: { group, kind } }: Named): boolean =>
  group === SOURCES && (kind === "HelmRepository" || kind === "HelmChart");

const SourceRef = Schema.Struct({ kind: Schema.String, name: Schema.String, namespace: maybe(Schema.String) });
const Chart = Schema.Struct({ chart: Schema.String, version: maybe(Schema.String), sourceRef: SourceRef });
const Applier = Schema.Struct({
  spec: Schema.Struct({
    path: maybe(Schema.String),
    sourceRef: maybe(SourceRef),
    chartRef: maybe(SourceRef),
    chart: maybe(Schema.Struct({ spec: Chart })),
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
  const chart = spec?.chart?.spec;
  const ref = spec?.sourceRef ?? spec?.chartRef ?? chart?.sourceRef;
  return (
    ref && {
      source: {
        kind: { group: SOURCES, kind: ref.kind },
        name: ref.name,
        namespace: ref.namespace ?? head.namespace,
      },
      path: chart === undefined ? spec?.path : [chart.chart, chart.version ?? []].flat().join(" "),
    }
  );
};

const Source = Schema.Struct({
  spec: Schema.Struct({ url: maybe(Schema.String) }),
  status: maybe(Schema.Struct({ artifact: maybe(Schema.Struct({ revision: maybe(Schema.String) })) })),
});
const sourceIn = Schema.decodeUnknownOption(Source);
/** Where a source is, without what one may sign in with there, and what Flux has of it. */
export const originOf = ({ raw }: KubeObject) => {
  const found = Option.getOrUndefined(sourceIn(raw));
  return {
    url: found?.spec.url?.replace(/\/\/[^/@]*:[^/@]*@/, "//"),
    revision: found?.status?.artifact?.revision,
  };
};

/** What one sets to have Flux look at it now. */
export const REQUESTED = "reconcile.fluxcd.io/requestedAt";
export const askedAt = (time: string) => ({ [REQUESTED]: time });

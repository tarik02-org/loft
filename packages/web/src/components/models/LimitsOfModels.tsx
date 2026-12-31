import type { Fact } from "@loft/client/models/modelFacts";
import type { Model } from "@loft/domain/Model";
import { ModelLimits } from "@loft/plugin/client/ModelLimits";
import type { LimitOf, ModelLimit, ModelLimitsProps } from "@loft/plugin/client/ModelLimits";
import { addedTo } from "@loft/plugin/host/contributed";
import { useNow } from "@loft/ui/useNow";
import type { ComponentType, ReactNode } from "react";

import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { usePlugins } from "#/plugins/plugins.ts";

type Draw = (limitOf: LimitOf) => ReactNode;
const NOBODY_SAYS: LimitOf = () => undefined;

interface NestedProps {
  readonly among: ReturnType<typeof addedTo<ModelLimits, ComponentType<ModelLimitsProps>>>;
  readonly before: LimitOf;
  readonly now: number;
  readonly children: Draw;
}

/** The first that knows something of a model counts, and one that breaks knows nothing. */
function Nested({ among: [first, ...others], before, now, children }: NestedProps): ReactNode {
  if (first === undefined) {
    return children(before);
  }
  const { plugin, key, thing: Known } = first;
  const next = (limitOf: LimitOf) => (
    <Nested among={others} before={(model) => before(model) ?? limitOf(model)} now={now}>
      {children}
    </Nested>
  );
  return (
    <PluginBoundary key={key} plugin={plugin} instead={next(NOBODY_SAYS)}>
      <Known now={now}>{next}</Known>
    </PluginBoundary>
  );
}

/** Draws a list of models with what plugins know of their limits. */
export const LimitsOfModels = ({ children }: { readonly children: Draw }) => (
  <Nested among={addedTo(usePlugins().contributed, ModelLimits)} before={NOBODY_SAYS} now={useNow()}>
    {children}
  </Nested>
);

/** Only from here on there is a sign: until then nobody has to think of it. */
const NEARLY = 0.8;
const percent = new Intl.NumberFormat("en", { style: "percent" });

const partNearlyUsed = (limit: ModelLimit | undefined): string | undefined =>
  limit === undefined || limit.used === null || limit.used <= NEARLY ? undefined : percent.format(limit.used);

/** How much of its limit is used, where that is nearly all; nothing otherwise. */
export const nearlyUsed = (limit: ModelLimit | undefined): string | undefined => {
  const part = partNearlyUsed(limit);
  return part === undefined ? undefined : `${part} used`;
};

/** Where its line has too little room, only the number is seen: the word goes to a second line, which is cut off. */
export const LimitSign = ({ limit }: { readonly limit: ModelLimit | undefined }) => {
  const part = partNearlyUsed(limit);
  return (
    part !== undefined && (
      <span className="ms-auto flex h-lh min-w-min shrink-[99999999] flex-wrap justify-end gap-x-1 overflow-hidden text-2xs text-warning-foreground tabular-nums">
        <span>{part}</span> <span>used</span>
      </span>
    )
  );
};

/** What there is to know of a model, with its limits. */
export const withLimits = (facts: ReadonlyArray<Fact>, limitOf: LimitOf, model: Model): ReadonlyArray<Fact> => [
  ...facts,
  ...(limitOf(model.id)?.lines ?? []),
];

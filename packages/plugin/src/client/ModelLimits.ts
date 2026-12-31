import type { ModelId } from "@loft/domain/Model";
import type { ComponentType, ReactNode } from "react";

import { Opening } from "../Opening.ts";

/** How much is left of what a provider allows for a model. */
export interface ModelLimit {
  /** The part that is used of the limit that is the nearest to its end, from 0 to 1; `null` where nobody knows. */
  readonly used: number | null;
  /** All that count for the model, each in a few words: `5 hours`, `92% used, resets 14:30`. */
  readonly lines: ReadonlyArray<{ readonly label: string; readonly value: string }>;
}
export type LimitOf = (model: ModelId) => ModelLimit | undefined;

export interface ModelLimitsProps {
  readonly now: number;
  readonly children: (limitOf: LimitOf) => ReactNode;
}

/**
 * What the plugin knows of the limits of models. It is drawn around a list of models while that is open, and draws
 * `children`. The app has a sign beside those that are nearly at their end.
 */
export class ModelLimits extends Opening<ModelLimits, ComponentType<ModelLimitsProps>>()(
  "@loft/plugin/client/ModelLimits",
) {}

import { partsOf } from "@loft/domain/Model";
import type { Model, ModelId } from "@loft/domain/Model";
import type { InsteadOf } from "@loft/domain/Thread";

import { wakeTime } from "@loft/utils/wallClock";

/** What a thread was given, by its name, or by its provider where the model is the same as the one that runs it. */
export const insteadName = (
  { insteadOf, model: now }: { readonly insteadOf: InsteadOf; readonly model: ModelId },
  models: ReadonlyArray<Pick<Model, "id" | "name">>,
): string => {
  const { profile, model } = insteadOf;
  const { name, provider } = partsOf(model);
  return profile ?? (name === partsOf(now).name ? provider : (models.find(({ id }) => id === model)?.name ?? name));
};

/** It is tried again before a turn, and not in between. */
export const untilWords = (until: number, now: number): string =>
  until <= now ? "until the next message" : `until ${wakeTime(until, now)}`;

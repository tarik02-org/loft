import type { Model } from "@loft/domain/Model";
import type { Resolved } from "@loft/domain/Settings";
import { limitedBy } from "@loft/domain/howModelsWork";
import { hindranceOf } from "@loft/domain/whoRuns";

interface Forbidden {
  readonly model: Model;
  /** Who does not let it be used, in words: `the zone Work`. */
  readonly by: string;
}

const keyOf = ({ id, made = id }: Model): string => made;

/** Of all models those that settings take away in a place, each once. One that another provider has there is not among them. */
export function forbiddenBy(
  settings: Resolved,
  all: ReadonlyArray<Model>,
  offered: ReadonlyArray<Model>,
): ReadonlyArray<Forbidden> {
  const known = new Set(offered.map(keyOf));
  return [...Map.groupBy(all, keyOf)].flatMap(([key, [model]]) => {
    if (model === undefined || known.has(key)) {
      return [];
    }
    const hindrance = hindranceOf(settings, all, { model: model.id, engine: null });
    if (hindrance === undefined || hindrance._tag === "Off") {
      return [];
    }
    const source = hindrance._tag === "Restriction" ? hindrance.said.source : hindrance.source;
    return source === undefined ? [] : [{ model, by: limitedBy(source) }];
  });
}

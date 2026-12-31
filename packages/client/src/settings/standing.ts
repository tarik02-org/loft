import type { EngineId } from "@loft/domain/Engine";
import { familyOf } from "@loft/domain/Model";
import type { Model } from "@loft/domain/Model";
import { ANY_MODEL, isMeant } from "@loft/domain/Restriction";
import type { Runner, Which } from "@loft/domain/Restriction";
import type { Resolved } from "@loft/domain/Settings";
import { allowedIn, missedFor, routesFor } from "@loft/domain/whoRuns";

/** What a default comes to: it is as it says, or something is in its way. */
type Standing =
  | { readonly _tag: "Fine" }
  /** Its engine is turned off, and these run the models meanwhile; none where nothing may. */
  | { readonly _tag: "Off"; readonly instead: ReadonlyArray<EngineId> }
  /** Restrictions leave it none of the models. */
  | { readonly _tag: "Forbidden" }
  /** The providers have none of them for that engine, or may not be used, and another one is taken. */
  | { readonly _tag: "NotThrough"; readonly providers: ReadonlyArray<string> };

const FINE: Standing = { _tag: "Fine" };

export function standingOf(
  { which, engine, providers }: Runner & { readonly which: Which },
  settings: Resolved,
  models: ReadonlyArray<Model>,
  running: ReadonlyArray<EngineId>,
): Standing {
  const meant = models.filter((model) => isMeant(which, model));
  if (!running.includes(engine)) {
    const missing = meant.filter((model) => missedFor(settings, running, model) === engine);
    const instead = missing.flatMap(({ id }) =>
      routesFor(settings, models, id)
        .slice(0, 1)
        .map((route) => route.engine),
    );
    return { _tag: "Off", instead: [...new Set(instead)] };
  }
  const own = meant.filter((model) => model.engine === engine);
  const allowed = allowedIn(settings, own);
  if (own.length > 0 && allowed.length === 0) {
    return { _tag: "Forbidden" };
  }
  return providers === undefined || allowed.some(({ provider }) => providers.includes(provider))
    ? FINE
    : { _tag: "NotThrough", providers };
}

/** The families that there are models of. */
export const familiesIn = (models: ReadonlyArray<Model>): ReadonlyArray<string> =>
  [...new Set(models.flatMap(({ id }) => familyOf(id) ?? []))].toSorted();

/** The engines that offer some of these models. */
export const offering = (which: Which, models: ReadonlyArray<Model>): ReadonlySet<EngineId> =>
  new Set(models.filter((model) => isMeant(which, model)).map(({ engine }) => engine));
/** The providers that have some of them for an engine. */
export const providing = (
  which: Which,
  engine: EngineId | undefined,
  models: ReadonlyArray<Model>,
): ReadonlyArray<string> => [
  ...new Set(
    models.filter((model) => model.engine === engine && isMeant(which, model)).map(({ provider }) => provider),
  ),
];

const rank = (which: Which) => (which === ANY_MODEL ? 2 : which.includes("/") ? 1 : 0);
/** What defaults are listed by: families, then models, and any other as the last. */
export const inOrder = (all: Iterable<Which>): ReadonlyArray<Which> =>
  [...new Set(all)].toSorted((one, other) => rank(one) - rank(other) || one.localeCompare(other));

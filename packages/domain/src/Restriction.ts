import * as Schema from "effect/Schema";

import { EngineId } from "./Engine.ts";
import { familyOf } from "./Model.ts";
import type { Model } from "./Model.ts";
import { makerOf } from "./modelNames.ts";

/** All models; of what runs them, all that no place says anything of. */
export const ANY_MODEL = "*";

/** Before whose a model is and what they call it. No name of a provider has this in it. */
const MADE = "made:";

/**
 * Which models are meant: `ANY_MODEL`, a family such as `Claude`, one of all who provide it by whose it is, such as
 * `made:anthropic/claude-opus-5-6`, or one of a single provider by its ID. Those for one model have a slash. One word,
 * so that settings can have something for each.
 */
export const Which = Schema.NonEmptyString;
export type Which = typeof Which.Type;

/** What runs models where nobody chooses. */
export const Runner = Schema.Struct({
  engine: EngineId,
  /** Where several provide the model: the first that can. The others come next when one cannot. */
  providers: Schema.optionalKey(Schema.NonEmptyArray(Schema.NonEmptyString)),
});
export type Runner = typeof Runner.Type;

/** What those models are to have, or must not. */
export const Restriction = Schema.Struct({
  models: Which,
  rule: Schema.Literals(["only", "never"]),
  by: Schema.Union([Schema.Struct({ engine: EngineId }), Schema.Struct({ provider: Schema.NonEmptyString })]),
});
export type Restriction = typeof Restriction.Type;

/** What rules need to know of a model. */
export type MeantModel = Pick<Model, "id" | "made">;
/** The word for one model: of all who provide it, where it is certain which one it is. */
export const whichOf = ({ id, made }: MeantModel): Which => (made === undefined ? id : `${MADE}${made}`);

export const isMeant = (which: Which, model: MeantModel): boolean =>
  which === ANY_MODEL || which === model.id || which === whichOf(model) || which === familyOf(model.id);

/**
 * The same for what is forbidden or limited. That is not to end because no catalog says any more whose a model is: then
 * it is meant if it is called the same.
 */
export const isMeantByRule = (which: Which, model: MeantModel): boolean =>
  isMeant(which, model) ||
  (model.made === undefined &&
    which.startsWith(MADE) &&
    makerOf(which.slice(MADE.length)).name === makerOf(model.id).name);

/** One that is gone is called by its ID. */
export interface Names {
  readonly engine: (id: EngineId) => string;
  readonly model: (which: Which) => string;
}
/** What the models that there are call one that a word is for. */
export const modelNamed =
  (models: ReadonlyArray<Pick<Model, "id" | "made" | "name">>): Names["model"] =>
  (which) =>
    models.find((one) => one.id === which || whichOf(one) === which)?.name ?? which.replace(MADE, "");

/** `All Claude models`, `Claude Opus 5.6`. */
export const whichInWords = (which: Which, { model }: Pick<Names, "model">): string =>
  which === ANY_MODEL ? "All models" : which.includes("/") ? model(which) : `All ${which} models`;

/** `All Claude models only on Claude Agent`. */
export const restrictionInWords = ({ models, rule, by }: Restriction, names: Names): string =>
  `${whichInWords(models, names)} ${rule} ${"engine" in by ? `on ${names.engine(by.engine)}` : `through ${by.provider}`}`;

import * as Schema from "effect/Schema";

import { Modality, ModelId, partsOf, Price } from "./Model.ts";
import { releaseOf } from "./modelNames.ts";
import type { Resolved } from "./Settings.ts";
import { allowedIn } from "./whoRuns.ts";
import { Zones } from "./Zones.ts";

// Which model makes images in a place: `docs/internals/models.md`.

/** A model that makes images, of a provider that a plugin can ask for them. */
export const ImageModel = Schema.Struct({
  id: ModelId,
  name: Schema.String,
  /** Who made it, as `vendorOf` calls that. */
  vendor: Schema.String,
  provider: Schema.String,
  isOff: Schema.optionalKey(Schema.Boolean),
  zones: Schema.optionalKey(Zones),
  made: Schema.optionalKey(Schema.String),
  /** When it came out, where that is known: `2026-12-08`. */
  released: Schema.optionalKey(Schema.String),
  takes: Schema.NullOr(Schema.Array(Modality)),
  price: Schema.NullOr(Price),
});
export type ImageModel = typeof ImageModel.Type;

type Rules = Parameters<typeof allowedIn>[0];

/** Those that may be used there. */
export const imageModelsIn = (settings: Rules, models: ReadonlyArray<ImageModel>): ReadonlyArray<ImageModel> =>
  allowedIn(settings, models);

const nameOf = (id: ModelId) => {
  const { name } = partsOf(id);
  return name.slice(name.lastIndexOf("/") + 1);
};

/**
 * The newest of one vendor, in all its variants and of all who provide it. Versions say which is newer only where the
 * name before them is the same, and else the day does on which any of that name came out.
 */
const newestOf = (ofVendor: ReadonlyArray<ImageModel>): ReadonlyArray<ImageModel> => {
  const all = ofVendor.map((model) => ({ model, release: releaseOf(nameOf(model.id)) }));
  const lines = [...Map.groupBy(all, ({ release }) => release.stem).values()].map((line) => ({
    version: Math.max(...line.map(({ release }) => release.version)),
    released: line.map(({ model }) => model.released ?? "").toSorted((one, other) => other.localeCompare(one))[0] ?? "",
    line,
  }));
  const [newest] = lines.toSorted(
    (one, other) => other.released.localeCompare(one.released) || other.version - one.version,
  );
  return newest?.line.flatMap(({ model, release }) => (release.version === newest.version ? [model] : [])) ?? [];
};

/**
 * What makes images where nobody has chosen, of what may be used there, in the order of the providers. An older model
 * never does while its vendor has a newer one there, whoever provides that. Then the provider of what a thread `uses`
 * comes first, and the first of all others after it. Of its models it is the one without anything behind its version.
 */
export const usualImageModel = (
  allowed: ReadonlyArray<ImageModel>,
  uses: ModelId | undefined,
): ImageModel | undefined => {
  const isNewest = new Set([...Map.groupBy(allowed, ({ vendor }) => vendor).values()].flatMap(newestOf));
  const newest = allowed.filter((model) => isNewest.has(model));
  const own = uses === undefined ? undefined : newest.find(({ provider }) => provider === partsOf(uses).provider);
  const first = own ?? newest[0];
  return newest
    .filter(({ provider }) => provider === first?.provider)
    .toSorted(
      (one, other) =>
        one.vendor.localeCompare(other.vendor) || one.id.length - other.id.length || one.id.localeCompare(other.id),
    )[0];
};

/**
 * What makes images there; nothing where that is turned off, or nothing can. What a person has chosen has no other in its
 * place while it may not be used: what is asked for would go to somebody whom they did not mean.
 */
export const imageModelIn = (
  settings: Rules & Pick<Resolved, "imageModel">,
  models: ReadonlyArray<ImageModel>,
  uses?: ModelId,
): ImageModel | undefined => {
  const allowed = imageModelsIn(settings, models);
  const said = settings.imageModel;
  return said === undefined ? usualImageModel(allowed, uses) : allowed.find(({ id }) => id === said.value);
};

/** Which an agent may name there, and what is taken where it names none; nothing where no image can be made. */
export const imageModelsFor = (
  settings: Parameters<typeof imageModelIn>[0],
  models: ReadonlyArray<ImageModel>,
  uses?: ModelId,
): { readonly usual: ImageModel; readonly models: ReadonlyArray<ImageModel> } | undefined => {
  const usual = imageModelIn(settings, models, uses);
  return usual === undefined ? undefined : { usual, models: imageModelsIn(settings, models) };
};

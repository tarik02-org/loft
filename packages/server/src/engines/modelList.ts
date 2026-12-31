import { effortFor } from "@loft/domain/howModelsWork";
import { modelIdOf, vendorOf } from "@loft/domain/Model";
import type { Effort } from "@loft/domain/Model";
import { hasVersion, releaseOf } from "@loft/domain/modelNames";
import type { EngineModel } from "@loft/engine/Engine";

import type { ProviderName } from "@loft/domain/Provider";

import type { SignedInModel } from "../providers/Harnesses.ts";

/** What the vendors' own apps start with; models that do not take it get the nearest below. */
const defaultEffort = (vendor: string, efforts: ReadonlyArray<Effort>): Effort =>
  effortFor({ efforts, defaultEffort: "off" }, vendor === "Claude" ? "high" : "medium", undefined, undefined);

/** The models that providers offer, the newest of each kind first. */
export function listModels(
  offered: ReadonlyArray<{ readonly provider: ProviderName; readonly models: ReadonlyArray<SignedInModel> }>,
): ReadonlyArray<EngineModel> {
  const all = offered.flatMap(({ provider, models }) =>
    models.map((model) => ({
      provider,
      model,
      // One that is only called `opus` has the version that its maker says.
      release: releaseOf(hasVersion(model.id) ? model.id : (model.made ?? model.id)),
    })),
  );
  return all
    .toSorted(
      (one, other) =>
        other.release.version - one.release.version || Number(one.release.dated) - Number(other.release.dated),
    )
    .map(({ provider, model, release: { line, version, dated } }): EngineModel => {
      const id = modelIdOf(provider, model.id);
      const vendor = vendorOf(model.made === undefined ? { id } : { id, made: model.made });
      const { window, longestInput, longestAnswer, takes, makes, price, made } = model;
      // One that nobody knows anything of is not asked to think.
      const efforts = model.efforts ?? ["off"];
      const listed: EngineModel = {
        id,
        name: model.name,
        vendor,
        provider,
        efforts,
        defaultEffort: defaultEffort(vendor, efforts),
        superseded: all.some(
          (other) =>
            other.provider === provider &&
            other.release.line === line &&
            (other.release.version > version || (other.release.version === version && dated && !other.release.dated)),
        ),
        facts: {
          window,
          longestInput,
          longestAnswer,
          efforts: model.efforts,
          takes,
          makes,
          price,
          ...(model.speedPrices === undefined ? {} : { speedPrices: model.speedPrices }),
        },
      };
      return Object.assign(
        listed,
        made === undefined ? {} : { made },
        model.speeds === undefined ? {} : { speeds: model.speeds },
      );
    });
}

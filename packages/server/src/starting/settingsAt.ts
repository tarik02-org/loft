import type { ModelId } from "@loft/domain/Model";
import { partsOf } from "@loft/domain/Model";
import { levelNamed } from "@loft/domain/Level";
import { NotFound } from "@loft/domain/error";
import type { Holding } from "@loft/domain/Policy";
import type { ChangePlace, SettingWanted } from "@loft/domain/Request";
import { knownSetting, saidBefore } from "@loft/domain/settingValues";
import type { Named, SettingValue } from "@loft/domain/settingValues";
import { changedBy } from "@loft/domain/SettingsChange";
import type { SettingsChange } from "@loft/domain/SettingsChange";
import { layersOf, resolve } from "@loft/domain/Settings";
import type { Layer, Settings, Source } from "@loft/domain/Settings";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import { Catalog } from "../catalog/Catalog.ts";
import { Engines } from "../engines/Engines.ts";
import { Profiles } from "../profiles/Profiles.ts";
import { Projects } from "../projects/Projects.ts";

const isOf =
  (at: Holding) =>
  ({ kind, id }: Source): boolean => {
    switch (at._tag) {
      case "Everywhere":
        return kind === "global";
      case "Zone":
        return kind === "zone" && id === at.zoneId;
      case "Project":
        return kind === "project" && id === at.projectId;
    }
  };

/** What a setting says by these places together. */
export const valueIn = (
  { page, row }: Pick<SettingWanted, "page" | "row">,
  layers: ReadonlyArray<Layer>,
  named: Named,
): SettingValue | undefined => knownSetting(page, row)?.value(resolve(layers), named);

/** The same where one of them says this besides. Without any layers it is all that is said. */
export const withOwn = (layers: ReadonlyArray<Layer>, at: Holding, change: SettingsChange): ReadonlyArray<Layer> =>
  layers.map((layer) => (isOf(at)(layer.source) ? { ...layer, settings: changedBy(layer.settings, change) } : layer));

/** How a place is that a change could be for, whose own settings are these by now. */
export const placeIn = (
  { at, name }: Pick<ChangePlace, "at" | "name">,
  setting: SettingWanted,
  layers: ReadonlyArray<Layer>,
  named: Named,
  own: Settings | undefined = layers.find(({ source }) => isOf(at)(source))?.settings,
): ChangePlace => {
  const now = layers.map((layer) =>
    own !== undefined && isOf(at)(layer.source) ? { ...layer, settings: own } : layer,
  );
  const { words = "", source } = valueIn(setting, now, named) ?? {};
  return { at, name, value: words, source: source ?? null, before: saidBefore(own ?? {}, setting.change) };
};

/** Whether a place is as it was shown. What it is called, and who says it there, may have another name. */
export const isAsShown = (shown: ChangePlace, now: ChangePlace): boolean =>
  shown.value === now.value &&
  shown.source?.kind === now.source?.kind &&
  shown.source?.id === now.source?.id &&
  Equal.equals(shown.before, now.before);

/** What counts in each place that has settings, and what people call what is in them. */
export const makeSettingsAt = Effect.fn("makeSettingsAt")(function* () {
  const catalog = yield* Catalog;
  const engines = yield* Engines;
  const profiles = yield* Profiles;
  const projects = yield* Projects;

  return {
    /** From the widest place to this one. */
    layers: Effect.fn("settingsAt.layers")(function* (at: Holding): Effect.fn.Return<ReadonlyArray<Layer>, NotFound> {
      if (at._tag === "Project") {
        return (yield* projects.equipped(at.projectId)).layers;
      }
      const { settings, presets } = yield* catalog.defaults;
      if (at._tag === "Everywhere") {
        return layersOf(settings, undefined, [], presets);
      }
      const zone =
        (yield* catalog.zones).find(({ id }) => id === at.zoneId) ??
        (yield* new NotFound({ entity: "Zone", id: at.zoneId }));
      return layersOf(settings, zone, [], presets);
    }),
    named: Effect.gen(function* (): Effect.fn.Return<Named> {
      const models = new Map<ModelId, string>((yield* engines.models).map(({ id, name }) => [id, name]));
      const profileNames = new Map((yield* profiles.list).map(({ id, name }) => [id, name]));
      const levels = yield* catalog.levels;
      return {
        model: (id) => models.get(id) ?? partsOf(id).name,
        profile: (id) => profileNames.get(id) ?? id,
        level: (id) => levelNamed(levels, id).name,
      };
    }),
  };
});

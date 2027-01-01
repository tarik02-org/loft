import type { Preset } from "@loft/domain/Preset";
import type * as Project from "@loft/domain/Project";
import { byId, lineTo } from "@loft/domain/projectTree";
import { layersOf, resolve } from "@loft/domain/Settings";
import type * as Settings from "@loft/domain/Settings";
import type { Zone } from "@loft/domain/Zone";

/** What settings are read from. */
interface Configured {
  readonly presets?: ReadonlyArray<Preset>;
  readonly settings: Settings.Settings;
  readonly zones: ReadonlyArray<Zone>;
  readonly projects: ReadonlyArray<Project.Project>;
}

/** What the settings say for a project, or for one that is to be inside another. */
export function settingsFor(
  { settings, presets, zones, projects }: Configured,
  { id, parentId, zoneId }: Pick<Project.Project, "parentId"> & Partial<Pick<Project.Project, "id" | "zoneId">>,
  /** What a thread there says itself. */
  narrower: ReadonlyArray<Settings.Layer> = [],
): Settings.Resolved {
  const line = lineTo(byId(projects), id ?? parentId);
  const zone = zones.find((one) => one.id === (line.at(-1)?.zoneId ?? zoneId));
  return resolve([...layersOf(settings, zone, line, presets), ...narrower]);
}

/** A place that is being changed: who it is, whoever shows it knows. */
const HERE: Settings.Source = { kind: "global", id: null, name: "" };

const said = <A>(value: A | undefined): ReadonlyArray<Settings.Said<A>> =>
  value === undefined ? [] : [{ source: HERE, value }];

/** What holds of models in a place that says this itself, below what the places above it say. */
export function withOwn(
  inherited: Settings.Resolved,
  { providers = {}, engines, restrictions, modelSettings, limits }: Settings.Settings,
): Settings.Resolved {
  return {
    ...inherited,
    providers: new Map([
      ...inherited.providers,
      ...Object.entries(providers).map(([name, value]) => [name, { source: HERE, value }] as const),
    ]),
    engines: [...inherited.engines, ...said(engines)],
    restrictions: [...inherited.restrictions, ...said(restrictions)],
    modelSettings: [...inherited.modelSettings, ...said(modelSettings)],
    limits: [...inherited.limits, ...said(limits)],
  };
}

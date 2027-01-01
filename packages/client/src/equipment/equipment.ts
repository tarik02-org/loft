import { availableIn } from "@loft/domain/EntityScope";
import type { Preset } from "@loft/domain/Preset";
import { ENV, kindOf, refOf } from "@loft/domain/Equipment";
import type { EquipmentWord, InstanceRef, Level } from "@loft/domain/Equipment";
import type * as Environment from "@loft/domain/Environment";
import { levelIn, saidToPeople, standingIn } from "@loft/domain/Instance";
import type { Instance, Placed, View } from "@loft/domain/Instance";
import { byId, lineTo } from "@loft/domain/projectTree";
import { layersOf, resolve } from "@loft/domain/Settings";
import type * as Settings from "@loft/domain/Settings";
import type * as Project from "@loft/domain/Project";
import type * as Zone from "@loft/domain/Zone";
import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import { isIn } from "@loft/domain/Zones";
import * as SearchWords from "@loft/utils/SearchWords";

import { attachedIn } from "#/equipment/environments.ts";

interface Known {
  readonly projects: ReadonlyArray<Pick<Project.Project, "id" | "zoneId">>;
  readonly environments: ReadonlyArray<Pick<Environment.Environment, "id" | "zones">>;
}

/** Whether all of it is in a zone. */
export const fitsTogether = (
  { projects, environments }: Known,
  { parentId, environmentIds }: Project.NewPlace,
  zoneId: Zone.ZoneId,
): boolean =>
  (parentId === null || projects.find(({ id }) => id === parentId)?.zoneId === zoneId) &&
  attachedIn(environments, environmentIds).every(({ zones }) => isIn(zones, zoneId));

export const LEVELS: Readonly<Record<Level, string>> = {
  on: "On",
  demand: "On demand",
  off: "Off",
};
/** What each means, for who chooses one. */
export const LEVEL_HINTS: Readonly<Record<Level, string>> = {
  on: "Agents have it from the start",
  demand: "Agents know about it, and add it when they need it",
  off: "Agents don't know about it. You can still add it",
};

/** As people read several of a kind: `MCP servers`. */
export const severalOf = ({ kindName }: Pick<Instance, "kindName">): string => `${kindName}s`;

interface Places extends Known {
  readonly equipment: ReadonlyArray<Instance>;
  readonly environments: ReadonlyArray<Pick<Environment.Environment, "id" | "name" | "zones">>;
}

/** What is known where a message is written, before there is a project too. */
export interface Written extends Project.NewPlace {
  /** None before there is a project. */
  readonly id?: Project.ProjectId;
  /** Before there is a project, the one that it will be in. */
  readonly zoneId: Zone.ZoneId;
  readonly equipment: ReadonlyArray<EquipmentWord>;
}

const pages = new WeakMap<ReadonlyArray<Instance>, ReadonlyMap<SettingsPageId, ReadonlyMap<string, Instance>>>();
const references = new WeakMap<ReadonlyArray<Instance>, ReadonlyMap<InstanceRef, ReadonlyArray<Instance>>>();

const withRef = (equipment: ReadonlyArray<Instance>, ref: InstanceRef) => {
  let known = references.get(equipment);
  if (known === undefined) {
    known = Map.groupBy(equipment, (one) => one.ref);
    references.set(equipment, known);
  }
  return known.get(ref) ?? [];
};

/** What a row on a page of the settings stands for. */
export function equipmentAt(
  equipment: ReadonlyArray<Instance>,
  page: SettingsPageId,
  row: string,
): Instance | undefined {
  let known = pages.get(equipment);
  if (known === undefined) {
    const index = new Map<SettingsPageId, Map<string, Instance>>();
    for (const instance of equipment) {
      const place = instance.place;
      if (place.row === null) {
        continue;
      }
      const rows = index.get(place.page) ?? new Map<string, Instance>();
      if (!rows.has(place.row)) {
        rows.set(place.row, instance);
        index.set(place.page, rows);
      }
    }
    pages.set(equipment, index);
    known = index;
  }
  return known.get(page)?.get(row);
}

/** How everything is for the threads there. What is of other zones is left out. */
export function placed(known: Places, at: Written, settings: Settings.Resolved): ReadonlyArray<Placed> {
  const view: View = {
    zoneId: at.zoneId,
    words: at.equipment,
    settings,
    attached: new Set(attachedIn(known.environments, at.environmentIds).map(({ name }) => refOf(ENV, name))),
  };
  return known.equipment.flatMap((instance): ReadonlyArray<Placed> => {
    const { standing, level } = standingIn(view, instance);
    return standing === "outside" ? [] : [{ instance, standing, level }];
  });
}

/** Those of a page of the settings that a project has or may have as it is, the main one of the settings first. */
export const onPage = (
  known: Places,
  at: Written,
  settings: Settings.Resolved,
  page: SettingsPageId,
): ReadonlyArray<{ readonly ref: InstanceRef; readonly row: string | null; readonly isHere: boolean }> => {
  const isMain = (ref: InstanceRef) => settings.mains.get(kindOf(ref))?.value === ref;
  return placed(known, at, settings)
    .filter(({ instance: { place } }) => place.page === page)
    .map(({ instance: { ref, place }, standing }) => ({ ref, row: place.row, isHere: standing === "here" }))
    .toSorted((one, other) => Number(isMain(other.ref)) - Number(isMain(one.ref)));
};

/** Of what was said for a thread that is to begin, what can be in a zone. */
export const saidFor = <Word extends Pick<EquipmentWord, "ref">>(
  known: Pick<Places, "equipment">,
  zoneId: Zone.ZoneId,
  words: ReadonlyArray<Word>,
  projects: ReadonlyArray<Project.ProjectId> = [],
): ReadonlyArray<Word> =>
  words.filter(({ ref }) => {
    const instance = withRef(known.equipment, ref)[0];
    return instance !== undefined && availableIn(instance, zoneId, projects);
  });

/** The environments that a new one has in a zone. */
export const environmentsAtFirst = (
  known: Places,
  zoneId: Zone.ZoneId,
  settings: Settings.Resolved,
): ReadonlyArray<Environment.EnvironmentId> =>
  known.environments.flatMap(({ id, name, zones }) => {
    const instance = withRef(known.equipment, refOf(ENV, name))[0];
    return instance !== undefined &&
      !instance.isTemporary &&
      isIn(zones, zoneId) &&
      levelIn(settings, instance).level === "on"
      ? [id]
      : [];
  });

type Placing = Pick<Project.Project, "id" | "parentId" | "name" | "zoneId" | "settings">;

interface Configured {
  readonly presets?: ReadonlyArray<Preset>;
  readonly settings: Settings.Settings;
  readonly zones: ReadonlyArray<Zone.Zone>;
  readonly projects: ReadonlyArray<Placing>;
}

/** How usual an instance is where nothing narrower speaks of it, and in words where it is otherwise. */
export function levelsOf(
  all: Configured,
  /** Or a group, by its key. */
  instance: Pick<Instance, "usual" | "zones" | "group" | "projectId"> & { readonly ref: string },
): { readonly usual: Level; readonly source: Settings.Source | undefined; readonly elsewhere: ReadonlyArray<string> } {
  const levelAt = (zone: Zone.Zone, line: ReadonlyArray<Placing> = []) =>
    levelIn(resolve(layersOf(all.settings, zone, line, all.presets)), instance).level;
  const { level: usual, source } = levelIn(resolve(layersOf(all.settings, undefined, [], all.presets)), instance);
  const known = byId(all.projects);
  const zones = all.zones.filter(({ id }) =>
    instance.projectId === undefined ? isIn(instance.zones, id) : known.get(instance.projectId)?.zoneId === id,
  );
  const attached = new Set(
    all.presets?.flatMap(({ holds, settings }) =>
      settings.equipment === undefined && settings.plugins === undefined
        ? []
        : holds.flatMap((hold) => (hold._tag === "Project" ? [hold.projectId] : [])),
    ),
  );
  const others = [
    ...zones
      .map((zone) => ({ level: levelAt(zone), name: `zone ${zone.name}` }))
      .filter(({ level }) => level !== usual),
    ...all.projects.flatMap(({ id, name, zoneId, settings }) => {
      const zone = zones.find((one) => one.id === zoneId);
      if (
        zone === undefined ||
        (settings.equipment === undefined && settings.plugins === undefined && !attached.has(id))
      ) {
        return [];
      }
      const line = lineTo(known, id);
      if (instance.projectId !== undefined && !line.some((one) => one.id === instance.projectId)) {
        return [];
      }
      const level = levelAt(zone, line);
      return level === levelAt(zone, line.slice(0, -1)) ? [] : [{ level, name: `project ${name}` }];
    }),
  ];
  return {
    usual,
    source,
    elsewhere: [...Map.groupBy(others, ({ level }) => level)].map(
      ([level, places]) => `${LEVELS[level]} in ${places.map(({ name }) => name).join(", ")}`,
    ),
  };
}

const inWords = (level: Level | undefined, where: string) => (level === undefined ? [] : [`${LEVELS[level]}${where}`]);
/** What settings say of just this, an instance or a group by its key, in words with each place. */
export const saidOf = (all: Configured, key: string): ReadonlyArray<string> => [
  ...inWords(all.settings.equipment?.[key], ""),
  ...(all.presets ?? []).flatMap(({ name, settings }) => inWords(settings.equipment?.[key], ` in preset “${name}”`)),
  ...all.zones.flatMap(({ name, settings }) => inWords(settings.equipment?.[key], ` in zone ${name}`)),
  ...all.projects.flatMap(({ name, settings }) => inWords(settings.equipment?.[key], ` in project ${name}`)),
];

/** The levels that an instance has, in words, with the places of each: where nothing else is said first. */
export const whereItIs = (all: Configured, instance: Instance): string => {
  const { usual, elsewhere } = levelsOf(all, instance);
  return [LEVELS[usual], ...elsewhere].join(" · ");
};

/** The same for a row of the settings; nothing if it is no instance now. */
export const whereOf = (all: Configured & Pick<Places, "equipment">, ref: InstanceRef): ReadonlyArray<string> =>
  withRef(all.equipment, ref).map((instance) => whereItIs(all, instance));

/** Those with words of `query` in their names or in what they are for. */
export const matching = <One extends { readonly instance: Instance }>(all: ReadonlyArray<One>, query: string) => {
  const words = SearchWords.of(query);
  return all.filter(({ instance }) => {
    const { ref, title = "", kindName } = instance;
    return SearchWords.areIn(`${ref} ${title} ${kindName} ${saidToPeople(instance)}`, words);
  });
};

/** What a person has changed who was shown one list of environments and wants another: nothing of what they did not see. */
export const equippedAs = (
  shown: ReadonlyArray<Environment.EnvironmentId>,
  wanted: ReadonlyArray<Environment.EnvironmentId>,
): Required<Project.EquipProject> => ({
  attach: wanted.filter((id) => !shown.includes(id)),
  detach: shown.filter((id) => !wanted.includes(id)),
});

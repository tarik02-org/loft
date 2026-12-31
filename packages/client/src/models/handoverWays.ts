import { AUTOMATIC } from "@loft/domain/Handover";
import type { HandoverWay } from "@loft/domain/Handover";
import type { PluginInfo } from "@loft/domain/Plugin";
import { capitalize } from "effect/String";

/** What a way is called while its plugin is off, by its ID, and what that is called. */
export const awayName = (way: string, infos: ReadonlyArray<PluginInfo> | undefined) => {
  const [plugin, id = way] = way.split("/");
  return {
    name: capitalize(id),
    plugin: infos?.find((info) => info.id === plugin)?.name ?? plugin,
  };
};

/** What a way is called, also one whose plugin is off now. */
export const wayName = (ways: ReadonlyArray<HandoverWay>, way: string): string =>
  way === AUTOMATIC
    ? "Automatic"
    : (ways.find(({ id }) => id === way)?.name ?? `${awayName(way, undefined).name} (off)`);

/** By its ID, and what it is called. */
type Option = readonly [id: string, name: string];

/** All ways, with one that was chosen before and whose plugin is off now. */
export const wayOptions = (ways: ReadonlyArray<HandoverWay>, chosen?: string): ReadonlyArray<Option> => [
  [AUTOMATIC, wayName(ways, AUTOMATIC)],
  ...ways.map(({ id, name }): Option => [id, name]),
  ...(chosen === undefined || chosen === AUTOMATIC || ways.some(({ id }) => id === chosen)
    ? []
    : [[chosen, wayName(ways, chosen)] as const]),
];

import { useEngines } from "#/queries/models.ts";
import type { EngineId } from "@loft/domain/Engine";

import { usePluginInfos } from "#/plugins/plugins.ts";

/** What an engine is called, also one that is turned off: its plugin has the same ID. */
export const useEngineNames = () => {
  const engines = useEngines();
  const infos = usePluginInfos();
  return (id: EngineId): string => [...engines, ...(infos ?? [])].find((one) => one.id === id)?.name ?? id;
};

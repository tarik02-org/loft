import { useProviderMarks } from "@loft/client/queries/models";
import { ALL_ZONES } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";

/** For which zones a provider is, by its name. One that is only an engine's own is for all. */
export function useZonesOfProviders() {
  const marks = useProviderMarks();
  return (name: string): Zones => marks.find((one) => one.name === name)?.zones ?? ALL_ZONES;
}

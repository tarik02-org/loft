import { unheard } from "@loft/utils/answering";
import type { Zone, ZoneId } from "@loft/domain/Zone";
import { createStore, useStore } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { StateStorage } from "zustand/middleware";

import { zoneForNew } from "#/projects/zoneOfPlace.ts";
import { useZones } from "#/queries/lists.ts";
import { knownNow } from "#/queries/together.ts";

/** In place of a zone, for the last place while all are shown. */
const ALL = "all";

interface Kept {
  readonly zoneId: ZoneId | null;
  /** Where somebody was last in each zone, by its ID. */
  readonly places: Readonly<Record<string, string>>;
}

/** Until the app says where: nothing is kept. */
const NOWHERE: StateStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const store = createStore<Kept>()(
  persist((): Kept => ({ zoneId: null, places: {} }), {
    name: "loft/zone",
    storage: createJSONStorage<Kept>(() => NOWHERE),
    skipHydration: true,
  }),
);

/** Goes on with what is kept there, and keeps it there from now on. */
export function keepShownZoneIn(storage: StateStorage): void {
  store.persist.setOptions({ storage: createJSONStorage<Kept>(() => storage) });
  unheard(store.persist.rehydrate());
}

/** With a single zone nobody needs to know of it. One that was removed shows all again. */
const shownAmong = (zones: ReadonlyArray<Zone>, id: ZoneId | null): Zone | undefined =>
  zones.length < 2 ? undefined : zones.find((zone) => zone.id === id);

/** The zone that this window shows; nothing while it shows all. */
export function useShownZone(): Zone | undefined {
  const id = useStore(store, ({ zoneId }) => zoneId);
  return shownAmong(useZones(), id);
}
/** The same, as it is now. */
export const shownZoneNow = (): Zone | undefined => shownAmong(knownNow().zones, store.getState().zoneId);

/** The zone that a new project will be in where nobody says another one. */
export function useZoneForNew(): ZoneId {
  return zoneForNew(useZones(), useShownZone());
}
/** The same, as it is now. */
export const zoneForNewNow = (): ZoneId => zoneForNew(knownNow().zones, shownZoneNow());

/** The same for who cannot wait for the list of zones. */
export function useShownZoneId(): ZoneId | undefined {
  const id = useStore(store, ({ zoneId }) => zoneId);
  return shownAmong(knownNow().zones, id)?.id;
}

/** Shows a zone, or all, and remembers where somebody is in it, by an address within the app. */
export const keepZone = (zoneId: ZoneId | null, place: string): void => {
  store.setState(({ places }) => ({ zoneId, places: { ...places, [zoneId ?? ALL]: place } }));
};

/** Where somebody was last in it; nothing for one that nobody was in yet. */
export const lastPlaceIn = (zone: Zone | undefined): string | undefined => store.getState().places[zone?.id ?? ALL];

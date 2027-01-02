import { keepShownZoneIn, keepZone, lastPlaceIn, shownZoneNow } from "@loft/client/finding/shownZone";
import { isShownIn, leadsTo } from "@loft/client/projects/zoneOfPlace";
import { knownNow } from "@loft/client/queries/together";
import type { Zone } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import { isPhoneNow } from "@loft/ui/useIsPhone";
import type { RouterHistory } from "@tanstack/react-router";

import { appRows, isOn } from "#/components/frame/appRows.ts";
import { contributedNow } from "#/plugins/plugins.ts";

// Each window has its own, also over a reload. A new one begins with what was chosen last on this device.
keepShownZoneIn({
  getItem: (name) => sessionStorage.getItem(name) ?? localStorage.getItem(name),
  setItem: (name, value) => {
    sessionStorage.setItem(name, value);
    localStorage.setItem(name, value);
  },
  removeItem: (name) => {
    sessionStorage.removeItem(name);
    localStorage.removeItem(name);
  },
});

/** The address of a place, without the settings that lie over it. */
function placeAt({ pathname, search }: RouterHistory["location"]): string {
  const params = new URLSearchParams(search);
  for (const name of ["settings", "row", "place"]) {
    params.delete(name);
  }
  return params.size === 0 ? pathname : `${pathname}?${params.toString()}`;
}

const leadsNow = (place: string, known: ReturnType<typeof knownNow>) => {
  const { pathname, searchParams } = new URL(place, window.location.origin);
  return leadsTo({ pathname, project: searchParams.get("project") }, known);
};

/** Remembers where somebody is in the zone that is shown, and goes along to the one of what they come to. */
export function followZone(history: RouterHistory): () => void {
  const look = () => {
    const known = knownNow();
    const shown = shownZoneNow();
    const place = placeAt(history.location);
    const leads = leadsNow(place, known);
    const isElsewhere = leads._tag === "Project" && !isShownIn(shown, onlyIn(leads.zoneId));
    keepZone(isElsewhere ? leads.zoneId : (shown?.id ?? null), place);
  };
  look();
  return history.subscribe(look);
}

/** Pages with a row in the sidebar have all there is, or go by the zone themselves: they are as good for another one. */
const isOfAll = (path: string): boolean => appRows(contributedNow()).some((row) => isOn(row, path));

/** Shows a zone, or all without one, and goes to where somebody was in it last. A phone stays at its list. */
export function showZone(history: RouterHistory, zone: Zone | undefined): void {
  const known = knownNow();
  const here = placeAt(history.location);
  const last = lastPlaceIn(zone);
  const isThere = (place: string) => {
    const leads = leadsNow(place, known);
    return leads._tag === "Page" || (leads._tag === "Project" && isShownIn(zone, onlyIn(leads.zoneId)));
  };
  const stays = isPhoneNow() || isOfAll(history.location.pathname);
  const next = stays ? here : ([last, here].find((place) => place !== undefined && isThere(place)) ?? "/");
  keepZone(zone?.id ?? null, next);
  if (next !== here) {
    history.push(next);
  }
}
